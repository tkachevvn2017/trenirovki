/* Read-only manufacturer catalogue. No workout data, credentials or GitHub API. */
(() => {
  'use strict';
  const BASE = new URL('technogym/', document.currentScript.src);
  const CACHE = 'tren-technogym-v1', PAGE = 24, MEMORY_PACKS = 3;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm = s => String(s || '').toLocaleLowerCase('ru').replace(/ё/g, 'е');
  let manifest, manifestPending, dialog, observer, epoch = 0, urls = [], active = 0;
  const pending = new Map(), memory = new Map(), jobs = [];
  const state = {query:'', line:'', type:'', group:'', page:0};
  const $ = s => dialog.querySelector(s);
  async function cache() { try { return await caches.open(CACHE); } catch (_) { return null; } }
  async function request(url) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000);
    try { const r = await fetch(url, {signal:controller.signal, cache:'no-cache'}); if (!r.ok) throw Error('HTTP ' + r.status); return r; }
    finally { clearTimeout(timer); }
  }
  function validManifest(m) {
    return m?.version === 1 && Array.isArray(m.items) && m.items.length > 0 && m.packs &&
      m.items.every(i => typeof i.id === 'string' && typeof i.name === 'string' && typeof i.original === 'string' &&
        /^https:\/\/www\.technogym\.com\//.test(i.url) && /^packs\/[a-z0-9-]+\.bin$/.test(i.pack) &&
        Number.isSafeInteger(i.offset) && i.offset >= 0 && Number.isSafeInteger(i.length) && i.length > 0 &&
        Number.isSafeInteger(m.packs[i.pack]?.bytes) && i.offset + i.length <= m.packs[i.pack].bytes);
  }
  async function loadManifest() {
    if (manifest) return manifest;
    if (!manifestPending) manifestPending = fetchManifest().finally(() => { manifestPending = null; });
    return manifestPending;
  }
  async function fetchManifest() {
    const c = await cache(), url = new URL('catalog.json', BASE).href;
    let r, m;
    try { r = await request(url); m = await r.clone().json(); if (!validManifest(m)) throw Error('Неверный каталог'); }
    catch (error) { r = await c?.match(url); if (!r) throw error; m = await r.json(); if (!validManifest(m)) throw error; }
    if (r.bodyUsed === false && c) try { await c.put(url, r); } catch (_) {}
    manifest = m;
    // Remove obsolete packs only after a valid manifest has been obtained.
    if (c) { const allowed = new Set(Object.keys(m.packs).map(p => new URL(p, BASE).href));
      for (const key of await c.keys()) if (key.url.includes('/packs/') && !allowed.has(key.url)) await c.delete(key); }
    return m;
  }
  function drain() {
    while (active < 2 && jobs.length) {
      const job = jobs.shift(); active++;
      job.run().then(job.resolve, job.reject).finally(() => { active--; drain(); });
    }
  }
  async function getPack(path) {
    if (memory.has(path)) { const b = memory.get(path); memory.delete(path); memory.set(path,b); return b; }
    if (pending.has(path)) return pending.get(path);
    const promise = new Promise((resolve, reject) => { jobs.push({resolve, reject, run:async () => {
      const url = new URL(path, BASE).href, c = await cache();
      let r = await c?.match(url), blob = r ? await r.blob() : null;
      if (blob?.size !== manifest.packs[path].bytes) {
        if (r) await c?.delete(url);
        r = await request(url); blob = await r.clone().blob();
        if (blob.size !== manifest.packs[path].bytes) throw Error('Неполный пакет фото');
        if (c) try { await c.put(url, r); } catch (_) {}
      }
      memory.set(path,blob); while (memory.size > MEMORY_PACKS) memory.delete(memory.keys().next().value);
      return blob;
    }}); drain(); });
    pending.set(path,promise);
    try { return await promise; } finally { pending.delete(path); }
  }
  function release() {
    epoch++; observer?.disconnect(); urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
  }
  async function showImage(el, item, ticket) {
    if (el.dataset.loading) return; el.dataset.loading = '1';
    try {
      const pack = await getPack(item.pack);
      if (ticket !== epoch || !dialog.open || !el.isConnected) return;
      const url = URL.createObjectURL(pack.slice(item.offset,item.offset + item.length,'image/jpeg')); urls.push(url);
      const img = new Image(); img.alt = item.original; img.decoding = 'async'; img.src = url;
      await img.decode(); if (ticket !== epoch || !el.isConnected) return;
      el.replaceChildren(img);
    } catch (_) {
      if (ticket === epoch && el.isConnected) { el.innerHTML = '<span>Не удалось загрузить фото<br><button type="button" data-tg-retry="'+esc(item.id)+'">Повторить</button></span>'; delete el.dataset.loading; }
    }
  }
  function watchImages() {
    const ticket = epoch;
    observer = new IntersectionObserver(entries => entries.forEach(e => {
      if (!e.isIntersecting) return; observer.unobserve(e.target);
      const item = manifest.items.find(i => i.id === e.target.dataset.tgImage); if (item) showImage(e.target,item,ticket);
    }), {root:dialog, rootMargin:'100px'});
    dialog.querySelectorAll('[data-tg-image]').forEach(el => observer.observe(el));
  }
  const options = (field, label) => `<option value="">${label}</option>` + [...new Set(manifest.items.flatMap(i => i[field]))].sort((a,b) => a.localeCompare(b,'ru')).map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  function reset() { Object.assign(state,{query:'',line:'',type:'',group:'',page:0}); }
  function shell() {
    release();
    dialog.innerHTML = `<div class="gym-top"><b>Каталог Technogym</b><button data-tg-close aria-label="Закрыть каталог">×</button></div>
      <div class="gym-body tg-list"><div class="gym-eyebrow">ОБОРУДОВАНИЕ TECHNOGYM</div><h2>Найдите свой<br>тренажёр<span>.</span></h2>
      <p class="gym-muted">${manifest.items.length} моделей · официальные фото · ${esc(manifest.date)}<br>${esc(manifest.coverage)}</p>
      <input id="tgSearch" type="search" placeholder="Жим ногами, Artis, Leg Press…" aria-label="Поиск Technogym">
      <div class="tg-selects"><label>Линейка<select id="tgLine">${options('line','Все линейки')}</select></label><label>Тип<select id="tgType">${options('type','Все типы')}</select></label><label>Группа мышц<select id="tgGroup">${options('groups','Все группы')}</select></label></div>
      <p id="tgCount" class="gym-muted" aria-live="polite"></p><div id="tgGrid" class="gym-grid"></div><div id="tgPages" class="tg-pages"></div>
      <details><summary>Источники и права на фото</summary><p class="gym-muted">© Technogym. Фото с официальных страниц производителя. Права принадлежат правообладателям; лицензия на распространение не получена. Каталог не является официальным приложением Technogym. Русские названия и группы — навигационные подписи. Каталог оборудования не является программой тренировок.</p><p class="gym-muted">Фото загружаются небольшими пакетами по мере просмотра. Уже просмотренные пакеты доступны без сети, пока браузер сохраняет кэш.</p></details></div>`;
    $('#tgSearch').value = state.query;
    for (const k of ['line','type','group']) $('#tg'+k[0].toUpperCase()+k.slice(1)).value = state[k];
    $('#tgSearch').oninput = e => {state.query = e.target.value; state.page = 0; renderGrid();};
    for (const k of ['line','type','group']) $('#tg'+k[0].toUpperCase()+k.slice(1)).onchange = e => {state[k] = e.target.value; state.page = 0; renderGrid();};
    renderGrid();
  }
  function renderGrid() {
    release();
    const q = norm(state.query).trim(), items = manifest.items.filter(i => (!state.line || i.line === state.line) && (!state.type || i.type === state.type) && (!state.group || i.groups.includes(state.group)) && norm([i.name,i.original,i.line,i.id,...i.groups].join(' ')).includes(q));
    const pages = Math.max(1,Math.ceil(items.length/PAGE)); state.page = Math.min(state.page,pages-1);
    $('#tgCount').textContent = `${items.length} из ${manifest.items.length} моделей`;
    $('#tgGrid').innerHTML = items.slice(state.page*PAGE,(state.page+1)*PAGE).map(i => `<article class="gym-card tg-card" data-tg-card="${esc(i.id)}"><div class="gym-photo" data-tg-image="${esc(i.id)}"><span class="gym-muted">Загрузка фото…</span></div><button data-tg-detail="${esc(i.id)}"><div class="gym-info"><small>${esc(i.line)} · ${esc(i.type)}</small><h3>${esc(i.name)}</h3><div class="gym-muted">${esc(i.original)}</div><p>${esc(i.groups.join(' · '))}<b>↗</b></p></div></button></article>`).join('') || '<p>Ничего не найдено. <button data-tg-reset>Сбросить фильтры</button></p>';
    $('#tgPages').innerHTML = pages > 1 ? `<button data-tg-page="-1" ${state.page===0?'disabled':''} aria-label="Предыдущая страница">‹ Назад</button><span>${state.page+1} / ${pages}</span><button data-tg-page="1" ${state.page===pages-1?'disabled':''} aria-label="Следующая страница">Далее ›</button>` : '';
    watchImages();
  }
  function detail(id) {
    const i = manifest.items.find(x => x.id === id); if (!i) return;
    release(); $('.tg-list').hidden = true;
    const panel = document.createElement('section'); panel.id = 'tgDetail';
    panel.innerHTML = `<div class="gym-body"><button data-tg-back>‹ Назад в каталог</button><p class="gym-eyebrow">${esc(i.line)} · ${esc(i.type)}</p><h2>${esc(i.name)}</h2><p class="gym-muted">${esc(i.original)} · ${esc(i.id)}</p></div><div class="gym-large" data-tg-image="${esc(i.id)}">Загрузка фото…</div><div class="gym-body"><p>${esc(i.groups.join(' · '))}</p><a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Официальная страница Technogym ↗</a><p class="gym-muted">Фото © Technogym. Все права принадлежат правообладателям. Лицензия на распространение не получена.</p><p class="gym-muted">Это каталог моделей. Соответствие тренажёру в вашем зале нужно проверить по маркировке.</p></div>`;
    dialog.append(panel); dialog.scrollTop = 0; watchImages(); panel.querySelector('button').focus({preventScroll:true});
  }
  async function open() {
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.className = 'gym tg'; dialog.id = 'technogym'; dialog.setAttribute('aria-label','Каталог Technogym'); document.body.append(dialog);
      dialog.addEventListener('close',release);
      dialog.onclick = e => {
        const b = e.target.closest('button,[data-tg-card]'); if (!b) return; const d = b.dataset;
        if ('tgClose' in d) dialog.close();
        if (d.tgRetry) {e.stopPropagation();const el = b.closest('[data-tg-image]'), item = manifest.items.find(i=>i.id===d.tgRetry); if(el&&item) showImage(el,item,epoch); return;}
        if (d.tgDetail || d.tgCard) detail(d.tgDetail || d.tgCard);
        if ('tgBack' in d) {$('#tgDetail')?.remove(); $('.tg-list').hidden = false; renderGrid(); $('#tgSearch').focus({preventScroll:true});}
        if ('tgReset' in d) {reset(); shell();}
        if (d.tgPage) {state.page += Number(d.tgPage); renderGrid(); $('#tgCount').scrollIntoView({block:'start'});}
        if ('tgLoad' in d) open();
      };
    }
    if (!dialog.open) dialog.showModal();
    dialog.innerHTML = '<div class="gym-top"><b>Каталог Technogym</b><button data-tg-close aria-label="Закрыть каталог">×</button></div><p class="gym-body" role="status">Загружаю список моделей…</p>';
    try {await loadManifest(); if (dialog.open) {reset(); shell(); dialog.scrollTop=0;}}
    catch (_) {if(dialog.open) dialog.innerHTML = '<div class="gym-top"><b>Каталог Technogym</b><button data-tg-close aria-label="Закрыть каталог">×</button></div><div class="gym-body"><p>Каталог пока недоступен. Для первого открытия нужна сеть и установленный пакет каталога.</p><button data-tg-load>Повторить</button></div>';}
  }

  // Personal exercise photos share catalogue packs/cache, never the personal photo sync.
  // Each connected, visible node owns its object URL; replaced nodes and closed dialogs release it.
  const personal = new Map();
  const visible = el => el.isConnected && (!el.closest('dialog') || el.closest('dialog').open);
  const personalObserver = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      personalObserver.unobserve(entry.target);
      loadPersonal(entry.target);
    }
  }, {rootMargin:'100px'});
  async function loadPersonal(el) {
    const rec = personal.get(el);
    if (!rec || rec.loading || rec.url || !visible(el)) return;
    rec.loading = true;
    try {
      const m = await loadManifest(), item = m.items.find(i => i.id === rec.id);
      if (!item) throw Error('Модель отсутствует');
      const pack = await getPack(item.pack);
      if (personal.get(el) !== rec || !visible(el)) return;
      const url = URL.createObjectURL(pack.slice(item.offset,item.offset+item.length,'image/jpeg'));
      rec.url = url;
      const probe = new Image(); probe.src = url; await probe.decode();
      if (personal.get(el) !== rec || !visible(el)) return;
      if (el.tagName === 'IMG') { el.src = url; el.hidden = false; if (el.nextElementSibling?.tagName === 'SPAN') el.nextElementSibling.hidden = true; }
      else { el.style.backgroundImage = `url("${url}")`; el.style.backgroundSize = 'contain'; el.style.backgroundPosition = 'center'; el.style.backgroundRepeat = 'no-repeat'; }
      el.dataset.tgReady = '1';
    } catch (_) {
      if (rec.url) { URL.revokeObjectURL(rec.url); rec.url = null; }
      if (personal.get(el) === rec && visible(el)) {
        el.dataset.tgFailed = '1';
        if (el.tagName === 'IMG' && el.nextElementSibling?.tagName === 'SPAN') {
          el.hidden = true; el.nextElementSibling.hidden = false;
          el.nextElementSibling.textContent = 'Фото Technogym недоступно. Нажмите, чтобы повторить.';
          el.nextElementSibling.onclick = ev => { ev.stopPropagation(); loadPersonal(el); };
        }
      }
    } finally { rec.loading = false; }
  }
  function scanPersonal() {
    for (const [el, rec] of personal) if (!visible(el) || el.dataset.tgPersonal !== rec.id) {
      personalObserver.unobserve(el); if (rec.url) URL.revokeObjectURL(rec.url);
      if (el.tagName === 'IMG') el.removeAttribute('src'); else el.style.backgroundImage = '';
      delete el.dataset.tgReady; personal.delete(el);
    }
    document.querySelectorAll('[data-tg-personal]').forEach(el => {
      if (!visible(el) || personal.has(el)) return;
      personal.set(el,{id:el.dataset.tgPersonal,url:null,loading:false}); personalObserver.observe(el);
    });
  }
  let scanScheduled = false;
  function schedulePersonal() {
    if (scanScheduled) return; scanScheduled = true;
    queueMicrotask(() => {scanScheduled = false; scanPersonal();});
  }
  const personalChanges = new MutationObserver(schedulePersonal);
  personalChanges.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['open','data-tg-personal']});
  document.addEventListener('close',schedulePersonal,true);
  window.addEventListener('online',() => {for (const [el,rec] of personal) if (!rec.url) loadPersonal(el);});
  schedulePersonal();

  document.addEventListener('click', e => {if(e.target.closest('[data-tg-open]')) open();});
})();
