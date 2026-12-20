import {t} from './i18n.js';
import {setupViews} from './views.js';
import {drawOriginal, originalPairs} from './original-reader.js';
const sourceWidth = image => image.naturalWidth ?? image.width;
const sourceHeight = image => image.naturalHeight ?? image.height;
const nativeScale = () => 1 / (window.devicePixelRatio || 1);
const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
const key = id => String(id);
const icons = {
  swap: '<path d="M3 7h17l-4-4M21 17H4l4 4"/>',
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6m0 6 7-7"/>',
  views: '<path d="M2 4h20v13H2zM7 21h10m-5-4v4M5 13l4-4 4 4 3-3 3 3"/><circle cx="16" cy="7" r="1"/>',
  folder: '<path d="M3 19V5h7l2 3h9v11Z"/><path d="M12 17v-6m-3 3 3-3 3 3"/>',
  split: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 2v20"/>',
  flip: '<rect x="3" y="8" width="13" height="13" rx="2"/><path d="M8 5V3h13v13h-2"/>',
  side: '<rect x="2" y="5" width="8" height="14" rx="1"/><rect x="14" y="5" width="8" height="14" rx="1"/>',
  handle: '<path d="m8 8-4 4 4 4m8-8 4 4-4 4"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
};
function icon(name) {
  return `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}
function button(action, title, content, cls = '') {
  return `<button type="button" data-act="${action}" title="${title}" aria-label="${title}" class="${cls}">${content}</button>`;
}
function picker(letter) {
  return `<div class="pic-picker">
    <span class="pic-letter">${letter}</span>
    <select aria-label="${t("图片 ")}${letter}" data-node="${letter}"></select>
    ${button('view' + letter, t('查看图片 ') + letter + t(' 大图'), icon('expand'))}
  </div>`;
}
function pane(letter) {
  return `<div class="pic-pane" data-side="${letter}"><span class="pic-label"></span></div>`;
}

export function createCompare(container, onPreview) {
  const root = document.createElement('section');
  root.className = 'pic-root';
  root.setAttribute('aria-label', t('图片对比'));
  root.innerHTML = `
    <div class="pic-header">
      <select class="pic-presets" aria-label="${t("预设对比")}" title="${t("预设对比")}"></select>
      <div class="pic-inputs">
        ${picker('A')}
        ${button('swap', t('交换两张图片'), icon('swap'))}
        ${picker('B')}
      </div>
      <div class="pic-files">
        ${button('views',t('从运行中的 PI 读取全尺寸图窗'),icon('views')+t('PI 图窗'),'pic-local pic-link')}
        ${button('local', t('从本机选择两张图片，仅在浏览器中查看'), icon('folder') + t('本地对比'), 'pic-local')}
        ${button('clear', t('移除本地图片与 PI 快照'), icon('close'))}
        <input hidden type="file" multiple accept="image/*" aria-label="${t("选择两张本地图片")}">
      </div>
    </div>
    <div class="pic-notice" role="status" hidden></div>
    <div class="pic-stage" tabindex="0" aria-label="${t("对比画面")}">
      ${pane('A')}${pane('B')}
      <div class="pic-handle" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100"
           aria-label="${t("分割线位置")}" aria-orientation="horizontal" hidden><span>${icon('handle')}</span></div>
      <div class="pic-state" role="status"></div>
    </div>
    <div class="pic-footer">
      <div class="pic-modes" role="group" aria-label="${t("对比模式")}">
        ${button('split', t('滑动分割'), icon('split') + t('滑动分割'))}
        ${button('flip', t('点击切换前后'), icon('flip') + t('前后切换'))}
        ${button('side', t('并排对比'), icon('side') + t('并排对比'))}
      </div>
      <span class="pic-hint"></span>
      <div class="pic-zoom" role="group" aria-label="${t("同步缩放")}">
        ${button('minus', t('缩小'), icon('minus'))}
        ${button('native', t('按原始像素查看'), '100%')}
        ${button('plus', t('放大'), icon('plus'))}
        ${button('fit', t('适应窗口'), t('适应窗口'))}
      </div>
    </div>
    <dialog class="pic-dialog" aria-label="${t("查看本地图片")}">
      <img alt="">
      ${button('close', t('关闭本地图片'), icon('close'))}
    </dialog>`;
  container.append(root);
  const find = s => root.querySelector(s);
  const control = action => find('[data-act="' + action + '"]');
  const stage = find('.pic-stage'), handle = find('.pic-handle');
  const presets = find('.pic-presets'), input = find('input');
  const dialog = find('.pic-dialog'), preview = find('.pic-dialog img');
  const notice = find('.pic-notice'), state = find('.pic-state'), hint = find('.pic-hint');
  const sides = ['A', 'B'].map(letter => {
    const pane = find('[data-side="' + letter + '"]');
    return {
      letter, pane, label: pane.querySelector('.pic-label'), picker: find('[data-node="' + letter + '"]'),
      open: control('view' + letter), id: '', image: null, src: '', status: 'empty',
    };
  });
  const life = new AbortController();
  const listen = (el, type, fn, options = {}) => el.addEventListener(type, fn, { ...options, signal: life.signal });
  let jobId, nodes = new Map(), pairs = [], locals = [], custom = false, fileError = '';
  let snapshots=[];
  let catalog, listing, latestJob, lookupError = false, retryCatalog;
  const local = location.hostname === '127.0.0.1';
  const indexURL = () => '/api/originals/' + encodeURIComponent(jobId);
  let mode = 'split', visible = 'A', split = 50, ready = false, unequal = false;
  let centerX = 0, centerY = 0, scale = 1, fitScale = 1, fitted = true;
  let width = 0, height = 0, viewWidth = 0, viewHeight = 0;
  let gesture = null;
  const pointers = new Map();
  const activeMode = () => unequal ? 'side' : mode;
  const valueOf = side => nodes.get(side.id);
  const nameOf = node => String(node.name || node.id);
  const valid = pair => nodes.has(key(pair.a)) && nodes.has(key(pair.b));
  const size = image => sourceWidth(image) + ' × ' + sourceHeight(image);
  const limit = () => Math.max(8 * nativeScale(), fitScale * 2);

  // Keep a common camera in source pixels, independent of panel and image sizes.
  function paint() {
    if (!ready || !viewWidth || !viewHeight) return;
    const maxX = Math.max(0, (width - viewWidth / scale) / 2);
    const maxY = Math.max(0, (height - viewHeight / scale) / 2);
    centerX = clamp(centerX, -maxX, maxX);
    centerY = clamp(centerY, -maxY, maxY);
    for (const { image } of sides) {
      let x = viewWidth / 2 - (sourceWidth(image) / 2 + centerX) * scale;
      let y = viewHeight / 2 - (sourceHeight(image) / 2 + centerY) * scale;
      if (scale === nativeScale()) {
        const unit = nativeScale();
        const rect = image.parentElement.getBoundingClientRect();
        x = Math.round((x + rect.left) / unit) * unit - rect.left;
        y = Math.round((y + rect.top) / unit) * unit - rect.top;
      }
      image.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    }
    const ratio = scale / nativeScale();
    stage.classList.toggle('pic-magnified',ratio>1);
    stage.classList.toggle('pic-movable', maxX + maxY > 0.01);
    control('native').textContent = (ratio < 0.1 ? (ratio * 100).toFixed(1) : Math.round(ratio * 100)) + '%';
    control('plus').title = ratio >= 1 ? t('放大查看像素') : t('放大');
    control('minus').disabled = scale <= Math.min(nativeScale(), fitScale) + 1e-6;
    control('plus').disabled = scale >= limit() - 1e-6;
  }
  function layout() {
    if (!ready) return;
    viewWidth = sides[0].pane.clientWidth;
    viewHeight = stage.clientHeight;
    if (!viewWidth || !viewHeight) return;
    fitScale = Math.min(nativeScale(), viewWidth / width, viewHeight / height);
    scale = fitted ? fitScale : clamp(scale, fitScale, limit());
    paint();
  }
  function fit() {
    centerX = centerY = 0;
    fitted = true;
    layout();
  }
  function zoom(next, x = 0, y = 0) {
    if (!ready) return;
    const z = clamp(next, fitScale, limit());
    centerX += x * (1 / scale - 1 / z);
    centerY += y * (1 / scale - 1 / z);
    scale = z;
    fitted = Math.abs(z - fitScale) < 1e-8;
    paint();
  }
  function divide(pos) {
    split = clamp(pos, 0, 100);
    stage.style.setProperty('--pic-split', split + '%');
    handle.setAttribute('aria-valuenow', String(Math.round(split)));
    handle.setAttribute('aria-valuetext', t('A 占 ') + Math.round(split) + '%');
  }
  function showNotice() {
    const messages = fileError ? [fileError] : [];
    if (lookupError) messages.push(t('未能读取本机原图索引，当前任务图片仅为预览。'));
    else if (ready && sides.some(s => valueOf(s)?.original?.unavailable))
      messages.push(t('部分原图已移动或无法读取，对应侧仅显示预览。'));
    if (unequal) {
      messages.push(`${t("尺寸不同（A ")}${size(sides[0].image)}${t("，B ")}${size(sides[1].image)}${t("），仅按相同比例并排显示，未拉伸。请选择同尺寸图片进行分割或切换。")}`);
    }
    notice.textContent = messages.join(' ');
    notice.hidden = !messages.length;
  }
  function render() {
    ready = sides.every(s => s.status === 'loaded');
    unequal = ready && size(sides[0].image) !== size(sides[1].image);
    const current = activeMode();
    stage.dataset.mode = current;
    stage.dataset.visible = visible;
    stage.classList.toggle('pic-ready', ready);
    handle.hidden = !ready || current !== 'split';
    state.hidden = ready;
    for (const m of ['split', 'flip', 'side']) {
      control(m).disabled = unequal && m !== 'side';
      control(m).setAttribute('aria-pressed', String(current === m));
    }
    for (const btn of root.querySelectorAll('.pic-zoom button')) btn.disabled = !ready;
    control('swap').disabled = !sides.every(s => s.id);
    control('clear').hidden = !locals.length && !snapshots.length;
    for (const s of sides) {
      const node = valueOf(s);
      s.open.disabled = !node || s.status !== 'loaded';
      const kind = node?.local ? t('本地') : node?.viewId ? 'PI' : s.image instanceof HTMLCanvasElement ? t('原图') : t('预览');
      const detail = s.status === 'loaded' ? kind + ' ' + size(s.image) + ' · ' : '';
      s.label.textContent = s.letter + '　' + detail + (node ? nameOf(node) : '');
      s.label.title = s.label.textContent;
      s.picker.title = s.label.title;
    }
    showNotice();
    if (!ready) {
      hint.textContent = t('本地图片仅在浏览器中查看');
      const bad = sides.filter(s => s.status === 'error');
      const reading = sides.filter(s => s.image instanceof HTMLCanvasElement);
      state.textContent = bad.length
        ? bad.map(s => s.letter).join(t('、')) + (bad.some(s => s.image instanceof HTMLCanvasElement)
          ? t(' 原图加载失败，请刷新重试。') : t(' 图片加载失败，请选择浏览器可显示的图片'))
        : sides.some(s => !s.id) ? t('选择两张图片进行对比，或拖入两张本地图片')
        : !catalog && listing ? t('正在查找本机原图…')
        : reading.length ? t('正在读取原图　') + reading.map(s => s.letter + ' ' + s.progress + '%').join('　') : t('正在加载图片…');
      return;
    }
    width = Math.max(...sides.map(s => sourceWidth(s.image)));
    height = Math.max(...sides.map(s => sourceHeight(s.image)));
    hint.textContent = current === 'flip' ? t('点击画面或按空格切换 · 当前 ') + visible :
      current === 'side' ? t('滚轮缩放 · 拖动同步平移') : t('拖动分割线或用方向键 · 滚轮缩放');
    layout();
  }
  function load(side) {
    const node = valueOf(side);
    const original = node?.original && !node.original.unavailable ? node.original : null;
    const url = indexURL() + '/' + encodeURIComponent(side.id);
    const waiting = !catalog && listing && !node?.local && !node?.viewId;
    const src = waiting ? '' : original ? url + '#' + JSON.stringify(original) : node?.src || '';
    if (side.src === src) {
      if (side.image) side.image.alt = nameOf(node);
      return;
    }
    side.reader?.abort();
    side.reader = null;
    if (side.image instanceof HTMLCanvasElement) side.image.width = 0;
    side.image?.remove();
    side.src = src;
    side.image = null;
    side.status = 'empty';
    if (!src) return;
    const img = original ? document.createElement('canvas') : new Image();
    side.image = img;
    side.status = 'loading';
    img.alt = nameOf(node);
    img.draggable = false;
    img.className = 'pic-image';
    function finish(ok) {
      if (life.signal.aborted || side.image !== img) return;
      side.status = ok && sourceWidth(img) && sourceHeight(img) ? 'loaded' : 'error';
      render();
    }
    side.pane.prepend(img);
    if (original) {
      side.reader = new AbortController();
      side.progress = 0;
      img.setAttribute('aria-label', nameOf(node));
      drawOriginal(img, url, original, side.reader.signal, progress => {
        if (side.image !== img) return;
        side.progress = progress;
        render();
      }).then(() => finish(true), () => finish(false));
      return;
    }
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = src;
  }
  function options(el, rows) {
    // Polling an unchanged job should not close a dropdown or interrupt a drag.
    if (rows.length === el.options.length && rows.every(([v, t], i) =>
      el.options[i].value === v && el.options[i].textContent === t)) return;
    el.replaceChildren(...rows.map(([v, t]) => new Option(t, v)));
  }
  function choose(a, b, reset = true) {
    const ids = [a, b];
    if (reset) {
      visible = 'A';
      fitted = true;
      centerX = centerY = 0;
      divide(50);
    }
    if (ready && a !== b && a === sides[1].id && b === sides[0].id) {
      for (const property of ['src', 'image', 'progress', 'reader']) {
        [sides[0][property], sides[1][property]] = [sides[1][property], sides[0][property]];
      }
      for (const s of sides) s.pane.prepend(s.image);
    }
    for (const [i, side] of sides.entries()) {
      side.id = ids[i] || '';
      side.picker.value = side.id;
      load(side);
    }
    const preset = pairs.find(p => key(p.a) === a && key(p.b) === b);
    presets.value = preset ? key(preset.id) : '';
    render();
  }
  function select(pairId) {
    const pair = pairs.find(p => String(p.id) === String(pairId));
    if (!pair || !valid(pair)) return false;
    fileError = '';
    custom = true;
    choose(key(pair.a), key(pair.b));
    presets.value = key(pair.id);
    return true;
  }
  function refresh(changed = false) {
    const keys = [...nodes.keys()];
    const rows = [...nodes].map(([id, n]) => [id, (n.local ? t('本地 · ') : n.original && !n.original.unavailable ? t('原图 · ') : '') + nameOf(n)]);
    for (const s of sides) {
      options(s.picker, [['', t('选择图片')], ...rows]);
      s.picker.disabled = !keys.length;
    }
    options(presets, [['', t('自定义对比')], ...pairs.map(p =>
      [key(p.id), String(p.name || nameOf(nodes.get(key(p.a))) + ' / ' + nameOf(nodes.get(key(p.b))))])]);
    presets.disabled = !pairs.length;
    let [a, b] = sides.map(s => nodes.has(s.id) ? s.id : '');
    if (changed || !custom && (!a || !b || catalog?.input || nodes.get(pairs[0]?.b)?.original || nodes.get(pairs[0]?.a)?.original)) {
      const first = pairs[0];
      a = first ? key(first.a) : keys[0];
      b = first ? key(first.b) : keys.length > 1 ? keys.at(-1) : '';
    } else {
      if (!a && sides[0].id) a = keys.find(k => k !== b);
      if (!b && sides[1].id) b = keys.findLast(k => k !== a);
    }
    choose(a, b, changed || (a || '') !== sides[0].id || (b || '') !== sides[1].id);
  }
  function populate(changed = false) {
    const job = latestJob;
    nodes = new Map((job?.nodes || []).filter(n => n.src).map(n => [
      key(n.id), {...n, original: catalog?.images?.[n.id]}
    ]));
    for (const f of [...locals,...snapshots]) nodes.set(f.id, f);
    pairs = originalPairs(nodes, (job?.pairs || []).filter(valid), catalog?.input);
    refresh(changed);
  }
  async function lookup(retry = true) {
    listing?.abort();
    const request = listing = new AbortController();
    try {
      const response = await fetch(indexURL(), {cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)])});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (request.signal.aborted) return;
      lookupError = false;
      catalog = data;
      // A newly submitted final can arrive just before its file is indexed.
      if (retry && latestJob.nodes.some(n => /\bv\d+\s+final\b/i.test(n.name) && !data.images[n.id]))
        retryCatalog = setTimeout(() => lookup(false), 1500);
    } catch {
      if (request.signal.aborted) return;
      lookupError = !catalog;
    }
    listing = null;
    populate();
  }
  function update(job) {
    const changed = jobId !== job?.id;
    latestJob = job;
    jobId = job?.id;
    if (changed) {
      custom = false;
      fileError = '';
      mode = 'split';
      catalog = null;
      lookupError = false;
      listing?.abort();
      listing = null;
    }
    const views=control('views');
    if(job?.bridge?.state==='connected'&&job.bridge.instance&&!views.dataset.instance)views.dataset.instance=job.bridge.instance;
    clearTimeout(retryCatalog);
    if (local && jobId && jobId !== '@local' && job.nodes?.length) lookup();
    populate(changed);
  }
  function releaseFiles() {
    if (dialog.open) dialog.close();
    preview.removeAttribute('src');
    for (const f of [...locals,...snapshots]) {
      URL.revokeObjectURL(f.src);
      nodes.delete(f.id);
    }
    locals = [];snapshots=[];
  }
  setupViews(root,()=>sides.map(valueOf),results=>{
    const old=sides.map(valueOf);
    const ids=results.map((v,i)=>v?.id||sides[i].id);
    for(const n of snapshots)if(!ids.includes(n.id)){
      nodes.delete(n.id);URL.revokeObjectURL(n.src);
    }
    snapshots=snapshots.filter(n=>ids.includes(n.id));
    const same=results.every((v,i)=>!v||v.viewId===old[i]?.viewId&&v.slot===old[i]?.slot);
    for(const v of results)if(v){nodes.set(v.id,v);snapshots.push(v);}
    custom=true;fileError='';
    for(const [i,s] of sides.entries())s.id=ids[i];
    refresh();
    choose(...ids,!same);
  },life);
  function addFiles(files) {
    if (files.length !== 2 || files.some(f => f.type && !f.type.startsWith('image/'))) {
      fileError = t('请一次选择两张浏览器可显示的图片（如 JPG、PNG 或 WebP）。');
      showNotice();
      return;
    }
    releaseFiles();
    locals = files.map(f => {
      const src = URL.createObjectURL(f);
      return { id: src, name: f.name, src, local: true };
    });
    for (const f of locals) nodes.set(f.id, f);
    custom = true;
    fileError = '';
    refresh();
    choose(locals[0].id, locals[1].id);
  }
  listen(input, 'change', () => {
    if (input.files.length) addFiles([...input.files]);
    input.value = '';
  });
  listen(root, 'dragover', e => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  listen(root, 'drop', e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles([...e.dataTransfer.files]);
  });
  listen(control('close'), 'click', () => dialog.close());
  listen(dialog, 'click', e => { if (e.target === dialog) dialog.close(); });
  listen(dialog, 'close', () => {
    preview.removeAttribute('src');
    preview.hidden = false;
    const canvas = dialog.querySelector('canvas');
    if (canvas) { canvas.width = 0; canvas.remove(); }
  });
  for (const s of sides) {
    listen(s.picker, 'change', () => {
      fileError = '';
      custom = true;
      choose(sides[0].picker.value, sides[1].picker.value);
    });
    listen(s.open, 'click', () => {
      const node = valueOf(s);
      if (!node) return;
      if (s.image instanceof HTMLCanvasElement) {
        const canvas = document.createElement('canvas');
        canvas.width = s.image.width;
        canvas.height = s.image.height;
        canvas.setAttribute('aria-label', nameOf(node));
        canvas.getContext('2d', {alpha:false}).drawImage(s.image, 0, 0);
        preview.hidden = true;
        dialog.prepend(canvas);
        dialog.showModal();
        return;
      }
      if (!node.local && !node.viewId && onPreview) return onPreview(node.id);
      preview.alt = nameOf(node);
      preview.src = node.src;
      dialog.showModal();
    });
  }
  listen(presets, 'change', () => {
    const p = pairs.find(p => key(p.id) === presets.value);
    if (p) select(p.id);
  });
  listen(control('swap'), 'click', () => {
    custom = true;
    choose(sides[1].id, sides[0].id, false);
  });
  listen(control('local'), 'click', () => input.click());
  listen(control('clear'), 'click', () => {
    releaseFiles();
    custom = false;
    fileError = '';
    refresh(true);
  });
  function flip() {
    visible = visible === 'A' ? 'B' : 'A';
    render();
  }
  for (const m of ['split', 'flip', 'side']) {
    listen(control(m), 'click', () => {
      if (mode === m && m === 'flip') return flip();
      mode = m;
      render();
      if (ready) (m === 'split' ? handle : stage).focus({ preventScroll: true });
    });
  }
  listen(control('minus'), 'click', () => zoom(scale / 1.4));
  listen(control('plus'), 'click', () => zoom(scale * 1.4));
  listen(control('fit'), 'click', fit);
  listen(control('native'), 'click', () => zoom(nativeScale()));

  function offset(x, y) {
    const rect = stage.getBoundingClientRect();
    const second = activeMode() === 'side' && x > rect.left + rect.width / 2;
    return [x - (second ? rect.right - viewWidth / 2 : rect.left + viewWidth / 2), y - rect.top - viewHeight / 2];
  }
  listen(stage, 'wheel', e => {
    if (!ready) return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewHeight : 1);
    const next = scale * Math.exp(clamp(-dy * (e.ctrlKey ? .01 : .002), -.55, .55));
    zoom(scale <= nativeScale() ? Math.min(next, nativeScale()) : next, ...offset(e.clientX, e.clientY));
  }, { passive: false });
  function moveDivider(x) {
    const rect = stage.getBoundingClientRect();
    divide(100 * (x - rect.left) / rect.width);
  }
  function pinch() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  listen(stage, 'pointerdown', e => {
    if (!ready || e.button !== 0 || pointers.size >= 2) return;
    const p = { x: e.clientX, y: e.clientY };
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      gesture = { pinch: pinch(), moved: true };
      return;
    }
    const sliding = activeMode() === 'split' && (handle.contains(e.target) || !stage.classList.contains('pic-movable'));
    (sliding ? handle : stage).focus({ preventScroll: true });
    gesture = { ...p, centerX, centerY, sliding, moved: false };
    if (sliding) moveDivider(p.x);
  });
  listen(stage, 'pointermove', e => {
    if (!ready || !gesture || !pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.pinch) {
      const a = gesture.pinch, b = pinch();
      zoom(scale * b.d / a.d, ...offset(a.x, a.y));
      centerX += (a.x - b.x) / scale;
      centerY += (a.y - b.y) / scale;
      gesture.pinch = b;
      paint();
      return;
    }
    if (gesture.sliding) return moveDivider(e.clientX);
    const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    gesture.moved = true;
    centerX = gesture.centerX - dx / scale;
    centerY = gesture.centerY - dy / scale;
    paint();
  });
  function release(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) {
      gesture = { ...pointers.values().next().value, centerX, centerY, moved: true };
      return;
    }
    if (ready && e.type === 'pointerup' && !gesture.moved && activeMode() === 'flip') flip();
    gesture = null;
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(stage, event, release);
  listen(stage, 'keydown', e => {
    if (!ready || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? 10 : 1;
    if (activeMode() === 'split' && ['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      const pos = { ArrowLeft: split - step, ArrowRight: split + step, ArrowDown: split - step,
        ArrowUp: split + step, Home: 0, End: 100 };
      divide(pos[e.key]);
    } else if (activeMode() === 'flip' && (e.key === ' ' || e.key === 'Enter')) flip();
    else if (e.key === '+' || e.key === '=') zoom(scale * 1.4);
    else if (e.key === '-') zoom(scale / 1.4);
    else if (e.key === '0') fit();
    else if (e.key === '1') zoom(nativeScale());
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  divide(50);
  update(null);
  return {
    update, select,
    compareInputs(a,b) {
      if(!nodes.has(a)||!nodes.has(b))return;
      custom=true;
      fileError='';
      choose(a,b);
    },
    destroy() {
      life.abort();
      observer.disconnect();
      releaseFiles();
      clearTimeout(retryCatalog);
      listing?.abort();
      for (const { image, reader } of sides) {
        reader?.abort();
        if (image instanceof HTMLCanvasElement) image.width = 0;
        else image?.removeAttribute('src');
      }
      pointers.clear();
      root.remove();
    },
  };
}
