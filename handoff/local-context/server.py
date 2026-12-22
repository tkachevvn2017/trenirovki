#!/usr/bin/python3
"""Местный сервер «Тренировок». Доступен только с этого Мака.
Проверка файлов без запуска:  python3 app/server.py --check"""
import hashlib, json, os, re, sys, threading, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from sync import Sync

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get('TREN_DATA', ROOT / 'data'))
PORT = int(os.environ.get('TREN_PORT', '8765'))
COLS = ('exercises', 'workouts', 'plans', 'days', 'body', 'settings', 'products')
ID = re.compile(r'[A-Za-z0-9_-]{1,80}')
DATE = re.compile(r'\d{4}-\d\d-\d\d')
LOCK = threading.RLock()
num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)


def split_ex_ids():
    """Коды упражнений, которые являются сплитами (kind == split)."""
    out = set()
    for p in (DATA / 'exercises').glob('*.json'):
        try:
            d = json.loads(p.read_bytes())
            if isinstance(d, dict) and d.get('kind') == 'split':
                out.add(p.stem)
        except (ValueError, OSError):
            pass
    return out


def day_problems(d):
    out, seen = [], set()
    for part, title in (('food', 'еда'), ('sugar', 'сахар')):
        if not isinstance(d.get(part), list):
            out.append(part + ' должен быть списком')
            continue
        for n, i in enumerate(d[part], 1):
            if not isinstance(i, dict) or not isinstance(i.get('id'), str) or not i['id']:
                out.append(f'{title} {n}: нет id')
                continue
            if i['id'] in seen:
                out.append(f'{title} {n}: id «{i["id"]}» повторяется')
            seen.add(i['id'])
            if part == 'food':
                if not i.get('name') or not i.get('meal'):
                    out.append(f'{title} {n}: нужны name и meal')
                if not all(num(i.get(k)) and i[k] >= 0 for k in ('kcal', 'p', 'f', 'c')):
                    out.append(f'{title} {n}: kcal, p, f, c - числа')
            elif not num(i.get('v')) or not 0.5 < i['v'] < 50:
                out.append(f'{title} {n}: v - число в ммоль/л')
    if d.get('type') not in (None, 'Силовая', 'Кардио', 'Отдых'):
        out.append('type: Силовая, Кардио или Отдых')
    a = d.get('activity')
    if a is not None:
        if not isinstance(a, dict):
            out.append('activity должен быть объектом')
        else:
            for k in ('totalKcal', 'activeKcal', 'steps'):
                if k in a and not (num(a[k]) and a[k] >= 0):
                    out.append(f'activity.{k} - число не меньше нуля')
            if 'source' in a and not isinstance(a['source'], str):
                out.append('activity.source должен быть строкой')
    return out


def product_problems(d):
    """Своя база продуктов: поля на базовое количество (per)."""
    out = []
    if not isinstance(d.get('name'), str) or not d['name'].strip():
        out.append('нет названия (name)')
    if d.get('unit') not in ('г', 'мл', 'шт', 'порц'):
        out.append('unit: г, мл, шт или порц')
    if not (num(d.get('per')) and d['per'] > 0):
        out.append('per - число больше нуля')
    for k in ('kcal', 'p', 'f', 'c'):
        if not (num(d.get(k)) and d[k] >= 0):
            out.append(k + ' - число не меньше нуля')
    for k in ('fiber', 'alc'):
        if k in d and not (num(d[k]) and d[k] >= 0):
            out.append(k + ' - число не меньше нуля')
    if 'portion' in d and not (num(d['portion']) and d['portion'] > 0):
        out.append('portion - число больше нуля')
    if 'barcode' in d and not (isinstance(d['barcode'], str) and re.fullmatch(r'\d{8,14}', d['barcode'])):
        out.append('barcode - 8–14 цифр')
    if 'verified' in d and not isinstance(d['verified'], bool):
        out.append('verified - true или false')
    if 'source' in d and not isinstance(d['source'], str):
        out.append('source - строка')
    if 'uses' in d and not (num(d['uses']) and d['uses'] >= 0):
        out.append('uses - число не меньше нуля')
    return out


def problems(col, d, ex_ids, stem='', split_ids=frozenset()):
    """Что не так с записью (пустой список - всё хорошо)."""
    if not isinstance(d, dict):
        return ['запись должна быть объектом']
    out = []
    if col == 'exercises':
        if not d.get('name'):
            out.append('нет названия (name)')
        if not isinstance(d.get('next') or {}, dict):
            out.append('next должен быть объектом')
        if d.get('kind') == 'split':
            parts = d.get('parts')
            if not isinstance(parts, list) or not parts:
                out.append('у сплита должен быть непустой список parts')
            else:
                if len(set(parts)) != len(parts):
                    out.append('в сплите повторяется упражнение')
                for x in parts:
                    if not isinstance(x, str) or x not in ex_ids:
                        out.append('в сплите нет упражнения: %s' % x)
                    elif x in split_ids:
                        out.append('сплит не может входить в другой сплит: %s' % x)
                if stem in parts:
                    out.append('сплит не может содержать сам себя')
        return out
    if col == 'products':
        return product_problems(d)
    if col == 'settings':
        if stem == 'favorites':
            dishes = d.get('dishes')
            if not isinstance(dishes, list):
                return ['нужен список избранных блюд']
            for dish in dishes:
                if not isinstance(dish, dict) or not dish.get('title') or not dish.get('items'):
                    return ['у блюда должны быть название и продукты']
                issues = day_problems({'food': dish['items'], 'sugar': []})
                if issues:
                    return issues
            return []
        if stem == 'body':  # цель по телу: {"goal": {"weight": [73, 74], ...}}
            return [] if isinstance(d.get('goal'), dict) else ['goal должен быть объектом']
        if stem == 'profile':  # профиль для расчёта основного обмена
            ok = d.get('sex') in ('m', 'f') and num(d.get('age')) and 5 < d['age'] < 120 and num(d.get('heightCm')) and 80 < d['heightCm'] < 250
            return [] if ok else ['profile: нужны sex (m или f), age и heightCm']
        ok = isinstance(d.get('targets'), dict) and all(isinstance(t, dict) and all(num(t.get(k)) for k in ('kcal', 'p', 'f', 'c')) for t in d['targets'].values())
        return [] if ok else ['targets: для каждого типа дня нужны числа kcal, p, f, c']
    undated = col == 'plans' and d.get('date') is None  # план «на любой день»
    if not undated and not (isinstance(d.get('date'), str) and DATE.fullmatch(d['date'])):
        out.append('дата должна быть вида 2026-12-13')
    if col in ('days', 'body'):
        if d.get('date') != stem[:10]:
            out.append('имя файла должно совпадать с датой')
        if col == 'days':
            return out + day_problems(d)
        if not num(d.get('weight')) and not num(d.get('waist')):
            out.append('нужен weight или waist')
        return out
    if not d.get('title'):
        out.append('нет названия (title)')
    if col == 'workouts':
        if d.get('status') not in ('open', 'done'):
            out.append('status: open или done')
        for k in ('sugarBefore', 'sugarAfter'):
            if d.get(k) is not None and not num(d[k]):
                out.append(k + ' должен быть числом, например 6.2')
    items = d.get('items')
    if not isinstance(items, list):
        return out + ['items должен быть списком']
    for n, i in enumerate(items, 1):
        if not isinstance(i, dict) or not isinstance(i.get('ex'), str):
            out.append(f'упражнение {n}: нет ex')
            continue
        if i['ex'] not in ex_ids:
            out.append(f'упражнение {n}: в exercises нет «{i["ex"]}»')
        if col == 'workouts':
            sets = i.get('sets')
            if i['ex'] in split_ids:
                if i.get('parts') is not None and (not isinstance(i['parts'], list) or not i['parts'] or not all(isinstance(x, str) and x in ex_ids for x in i['parts'])):
                    out.append(f'упражнение {n}: parts - список упражнений из справочника')
                if not isinstance(sets, list):
                    out.append(f'упражнение {n}: sets - список подходов сплита')
                else:
                    for k, s in enumerate(sets, 1):
                        if not isinstance(s, dict) or not s:
                            out.append(f'упражнение {n}: подход {k} должен быть объектом')
                            continue
                        for pid, v in s.items():
                            if pid not in ex_ids:
                                out.append(f'упражнение {n}: в подходе {k} неизвестное упражнение {pid}')
                            if not isinstance(v, dict) or not num(v.get('w')) or not num(v.get('r')):
                                out.append(f'упражнение {n}: в подходе {k} у «{pid}» нужны числа w и r')
            elif not isinstance(sets, list) or not all(isinstance(s, dict) and num(s.get('w')) and num(s.get('r')) for s in sets):
                out.append(f'упражнение {n}: sets - список подходов с числами w и r')
            if not isinstance(i.get('cardio') or {}, dict):
                out.append(f'упражнение {n}: cardio должен быть объектом')
    return out


def rev(raw):
    return hashlib.sha256(raw).hexdigest()[:16]


def load(manifest=None):
    out, errors = {c: [] for c in COLS}, []
    ex_ids = {p.stem for p in (DATA / 'exercises').glob('*.json')}
    split_ids = split_ex_ids()
    for col in COLS:
        for p in sorted((DATA / col).glob('*.json')):
            try:
                raw = p.read_bytes()
                d = json.loads(raw)
                bad = problems(col, d, ex_ids, p.stem, split_ids)
                if not ID.fullmatch(p.stem):
                    bad.append('имя файла: только латиница, цифры, - и _')
            except (ValueError, OSError):
                bad = ['файл не читается как JSON']
            if bad:
                errors.append({'file': f'{col}/{p.name}', 'why': '; '.join(bad)})
            else:
                if manifest is not None:
                    blob = hashlib.sha1(b'blob %d\0' % len(raw) + raw).hexdigest()
                    manifest.append(f'{col}/{p.stem}:{blob}')
                out[col].append({'id': p.stem, 'rev': rev(raw), 'data': d})
    return {**out, 'errors': errors}


def device_state(which):
    try:
        value = json.loads((ROOT / 'device-status' / (which + '.json')).read_bytes())
        if isinstance(value, dict) and isinstance(value.get('at'), int) and re.fullmatch('[a-f0-9]{64}', str(value.get('version', ''))):
            return value
    except (ValueError, OSError):
        pass
    return {}


def snapshot():
    manifest = []
    result = load(manifest)
    version = hashlib.sha256('\n'.join(sorted(manifest)).encode()).hexdigest()
    return result, version


def acknowledge():
    # Только после первого подтверждения телефона. Сами отметки не входят в версию.
    if not device_state('phone'):
        return
    result, version = snapshot()
    if result['errors'] or device_state('mac').get('version') == version:
        return
    path = ROOT / 'device-status' / 'mac.json'
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps({'at': int(time.time()*1000), 'version': version}) + '\n')
    os.replace(tmp, path)


SYNC = Sync(ROOT, LOCK, lambda: ['data/' + e['file'] for e in load()['errors']], acknowledge)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype='application/json; charset=utf-8'):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        if self.path.split('?')[0] == '/api/all':
            self.send_header('X-Sync-At', str(int(SYNC.last_ok * 1000)))
            state = ('off' if not SYNC.on else 'retry' if SYNC.fails else
                     'waiting' if SYNC.changed > SYNC.last_ok else 'ok' if SYNC.last_ok else 'start')
            self.send_header('X-Sync-State', state)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        ok = self.headers.get('Host') in (f'127.0.0.1:{PORT}', f'localhost:{PORT}')
        if not ok:
            self.send(403, {'code': 'чужой адрес'})
        return ok

    def do_GET(self):
        if not self.local():
            return
        path = self.path.split('?')[0]
        if path == '/':
            return self.send(200, (ROOT / 'app/index.html').read_bytes(), 'text/html; charset=utf-8')
        if path in ('/inbody.js', '/ocr/tesseract.min.js', '/ocr/worker.min.js',
                    '/ocr/tesseract-core-lstm.wasm.js', '/ocr/eng.traineddata.gz'):
            kind = 'application/octet-stream' if path.endswith('.gz') else 'text/javascript; charset=utf-8'
            return self.send(200, (ROOT / 'app' / path[1:]).read_bytes(), kind)
        if path == '/energy.js':
            return self.send(200, (ROOT / 'app/energy.js').read_bytes(), 'text/javascript; charset=utf-8')
        if path == '/zxing-browser.min.js':
            return self.send(200, (ROOT / 'app/zxing-browser.min.js').read_bytes(), 'text/javascript; charset=utf-8')
        if path == '/api/all':
            with LOCK:
                records, version = snapshot()
                return self.send(200, {**records, 'sync': SYNC.error, 'version': version,
                                       'peer': device_state('phone')})
        m = re.fullmatch(r'/photos/([A-Za-z0-9_-]+\.jpg)', path)
        if m and (ROOT / 'photos' / m[1]).is_file():
            return self.send(200, (ROOT / 'photos' / m[1]).read_bytes(), 'image/jpeg')
        self.send(404, {'code': 'не найдено'})

    def do_POST(self):
        if not self.local():
            return
        if self.path != '/api/refresh' or self.headers.get('X-Tren') != '1':
            return self.send(403, {'code': 'запрещено'})
        if not SYNC.on:
            return self.send(503, {'code': 'обмен отключён'})
        before = SYNC.cycles
        SYNC.wake.set()
        for _ in range(120):
            if SYNC.cycles > before and not SYNC.wake.is_set():
                break
            time.sleep(.1)
        self.send(200, {'complete': SYNC.cycles > before, 'ok': not SYNC.fails})

    def do_PUT(self):
        if not self.local():
            return
        ph = re.fullmatch(r'/api/photo/([A-Za-z0-9_-]{1,80}\.jpg)', self.path)
        if ph:  # фото тренажёра из приложения
            n = int(self.headers.get('Content-Length') or 0)
            if self.headers.get('X-Tren') != '1':
                return self.send(403, {'code': 'запрещено'})
            if not 0 < n < 8_000_000:
                return self.send(413, {'code': 'слишком большое фото'})
            raw = self.rfile.read(n)
            if raw[:3] != b'\xff\xd8\xff':
                return self.send(400, {'code': 'это не JPEG'})
            p = ROOT / 'photos' / ph[1]
            with LOCK:
                tmp = p.with_suffix('.tmp')
                tmp.write_bytes(raw)
                os.replace(tmp, p)
                SYNC.changed = time.time()
            return self.send(200, {})
        m = re.fullmatch(r'/api/(' + '|'.join(COLS) + r')/([A-Za-z0-9_-]{1,80})', self.path)
        # Заголовок X-Tren чужой сайт поставить не может: это защита от записи со сторонних страниц.
        if not m or self.headers.get('X-Tren') != '1':
            return self.send(403, {'code': 'запрещено'})
        n = int(self.headers.get('Content-Length') or 0)
        if not 0 < n < 1_000_000:
            return self.send(413, {'code': 'слишком большая запись'})
        try:
            req = json.loads(self.rfile.read(n))
            d, base = req['data'], req.get('rev')
        except (ValueError, KeyError, TypeError):
            return self.send(400, {'code': 'неверная запись'})
        p = DATA / m[1] / (m[2] + '.json')
        with LOCK:
            ex_ids = {x.stem for x in (DATA / 'exercises').glob('*.json')}
            bad = problems(m[1], d, ex_ids, m[2], split_ex_ids())
            if bad:
                return self.send(400, {'code': '; '.join(bad)})
            now = rev(p.read_bytes()) if p.exists() else None
            if now != base:
                return self.send(409, {'code': 'conflict'})
            d['updatedBy'] = 'app'
            d['updatedAt'] = time.strftime('%Y-%m-%dT%H:%M:%S')
            raw = (json.dumps(d, ensure_ascii=False, indent=1) + '\n').encode()
            tmp = p.with_suffix('.tmp')
            tmp.write_bytes(raw)
            os.replace(tmp, p)
            SYNC.changed = time.time()
        self.send(200, {'rev': rev(raw)})

    def do_DELETE(self):
        """Удаление тренировки кнопкой в приложении. Другие записи так не удаляются."""
        if not self.local():
            return
        m = re.fullmatch(r'/api/(workouts)/([A-Za-z0-9_-]{1,80})', self.path)
        if not m or self.headers.get('X-Tren') != '1':
            return self.send(403, {'code': 'запрещено'})
        n = int(self.headers.get('Content-Length') or 0)
        try:
            base = json.loads(self.rfile.read(n)).get('rev') if 0 < n < 10_000 else None
        except (ValueError, AttributeError):
            return self.send(400, {'code': 'неверный запрос'})
        p = DATA / m[1] / (m[2] + '.json')
        with LOCK:
            if p.exists():
                if rev(p.read_bytes()) != base:
                    return self.send(409, {'code': 'conflict'})
                p.unlink()
                SYNC.changed = time.time()
        self.send(200, {})


if __name__ == '__main__':
    if '--check' in sys.argv:
        r = load()
        for e in r['errors']:
            print('ОШИБКА', e['file'], '-', e['why'])
        print('Упражнений %d, тренировок %d, планов %d, дней питания %d, замеров веса %d, настроек %d, продуктов %d, ошибок %d' % (*(len(r[c]) for c in COLS), len(r['errors'])))
        sys.exit(1 if r['errors'] else 0)
    url = f'http://127.0.0.1:{PORT}/'
    try:
        ThreadingHTTPServer.request_queue_size = 64  # частые сохранения не должны получать отказ в соединении
        srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
    except OSError:
        print('Приложение уже запущено (или занят порт). Открываю', url)
        webbrowser.open(url)
        sys.exit(0)
    if SYNC.on:
        threading.Thread(target=SYNC.forever, daemon=True).start()
    print('Тренировки открыты:', url, flush=True)
    if '--no-open' not in sys.argv:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
