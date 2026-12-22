"""Обмен папки с закрытым хранилищем GitHub. Запускается из server.py.
Если одну запись изменили в двух местах, остаётся более новая, а вторая кладётся в conflicts/.
Дни питания (data/days) объединяются по продуктам и замерам: правки разных строк сохраняются все."""
import json, os, subprocess, time, threading

ENV = {**os.environ, 'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', 'GIT_TERMINAL_PROMPT': '0', 'LC_ALL': 'C'}


def merge_day(base, new, old):
    """Объединяет две версии дня. Возвращает (день, менялась ли одна строка в обеих)."""
    out, clash = dict(old), False
    for k in set(new) | set(base):
        if k not in ('food', 'sugar') and new.get(k) != base.get(k):
            if k in new:
                out[k] = new[k]
            else:
                out.pop(k, None)
    for part in ('food', 'sugar'):
        b, n, o = ({i['id']: i for i in d.get(part, [])} for d in (base, new, old))
        rows = []
        for i in o:
            if i in n:
                both = n[i] != b.get(i) and o[i] != b.get(i) and n[i] != o[i]
                clash |= both
                rows.append(o[i] if n[i] == b.get(i) else n[i])
            elif i not in b or o[i] != b[i]:
                rows.append(o[i])
        rows += [n[i] for i in n if i not in o and (i not in b or n[i] != b[i])]
        out[part] = rows
    return out, clash


class Sync:
    def __init__(self, root, lock, broken, receipt=None):
        self.root, self.lock, self.broken = root, lock, broken
        self.on = (root / '.git').is_dir()
        self.fails, self.error = 0, None
        self.last_ok = 0
        self.changed = 0
        self.receipt = receipt
        self.wake = threading.Event()
        self.cycles = 0

    def git(self, *a, ok=(0,)):
        r = subprocess.run(['/usr/bin/git', '-C', str(self.root), *a], env=ENV, capture_output=True, timeout=90)
        if r.returncode not in ok:
            raise RuntimeError(f'git {a[0]}: ' + (r.stderr or r.stdout).decode(errors='replace').strip()[-300:])
        return r

    def names(self, *a):
        return [x for x in self.git(*a).stdout.decode().split('\0') if x]

    def once(self):
        self.git('fetch', '-q', 'origin', 'main')
        with self.lock:
            if (self.root / '.git/MERGE_HEAD').exists():
                self.git('merge', '--abort')
            bad = self.broken()
            if self.receipt and not bad:
                self.receipt()
            self.git('add', '-A')
            for f in bad:  # недописанный файл не отправляем
                self.git('reset', '-q', '--', f)
            if self.git('diff', '--cached', '--quiet', ok=(0, 1)).returncode:
                self.git('commit', '-q', '-m', 'Записи с Мака')
            if self.behind():
                self.merge()
            ahead = int(self.git('rev-list', '--count', 'origin/main..HEAD').stdout)
        if ahead:
            self.git('push', '-q', 'origin', 'HEAD:main')

    def behind(self):
        return int(self.git('rev-list', '--count', 'HEAD..origin/main').stdout)

    def merge(self):
        r = self.git('merge', '-q', '--no-edit', 'origin/main', ok=(0, 1, 2))
        if not r.returncode:
            return
        bad = self.names('diff', '--name-only', '--diff-filter=U', '-z')
        if not bad:
            raise RuntimeError('merge: ' + (r.stderr or r.stdout).decode(errors='replace')[-300:])
        for f in bad:
            mine, other = (self.git('show', f':{n}:{f}', ok=(0, 128)) for n in (2, 3))
            mine, other = (x.stdout if x.returncode == 0 else None for x in (mine, other))
            keep, lose = (mine, other) if self.when(mine) >= self.when(other) else (other, mine)
            if f.startswith('data/days/') and lose is not None:
                base = self.git('show', f':1:{f}', ok=(0, 128))
                try:
                    day, clash = merge_day(json.loads(base.stdout) if base.returncode == 0 else {}, json.loads(keep), json.loads(lose))
                    keep = (json.dumps(day, ensure_ascii=False, indent=1) + '\n').encode()
                    lose = lose if clash else None
                except (ValueError, KeyError, TypeError, AttributeError):
                    pass  # не разобрали: остаётся новая версия, вторая уйдёт в conflicts
            (self.root / f).write_bytes(keep)
            if lose is not None and lose != keep:
                d = self.root / 'conflicts'
                d.mkdir(exist_ok=True)
                stem, ext = os.path.splitext(f.replace('/', '-'))
                (d / f'{stem}-{time.strftime("%Y%m%d-%H%M%S")}{ext}').write_bytes(lose)
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'Объединение записей')

    @staticmethod
    def when(raw):
        if raw is None:
            return ''  # удалённая запись уступает существующей
        try:
            return '1' + str(json.loads(raw).get('updatedAt') or '')
        except (ValueError, AttributeError):
            return '0'

    def forever(self, pause=20):
        while True:
            try:
                started = time.time()
                self.once()
                self.last_ok = started
                self.fails, self.error = 0, None
            except Exception as e:  # обмен не должен ронять приложение
                self.fails += 1
                print(time.strftime('%d.%m %H:%M:%S'), e, flush=True)
                if self.fails >= 6:
                    self.error = 'Записи с телефона пока не приходят на Мак: нет обмена с GitHub. Повторяю сам.'
            self.cycles += 1
            self.wake.wait(pause)
            self.wake.clear()
