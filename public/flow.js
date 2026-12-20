import {t} from './i18n.js';
import {compactGrid,orderedLayers} from './arrange.js';
import {decorate,processName} from './icons.js';
// Geometry is in image-board coordinates. Only the board transform changes on pan/zoom.
const W = 238, H = 184, DX = W + 172, DY = H + 98;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const keyOf = id => String(id);
const point = (x, y) => ({ x, y });
const length = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
let sequence = 0;

function graphOf(nodes) {
  const byId = new Map();
  for (const node of nodes) {
    const id = keyOf(node.id);
    byId.set(id, { id, node, incoming: [], outgoing: [], depth: 0 });
  }
  const links = [];
  for (const b of byId.values()) {
    for (const parent of b.node.parents || []) {
      const a = byId.get(keyOf(parent.id));
      if (!a || a === b) continue;
      const edge = { a, b, mask:parent.mask, op: String(parent.op || b.node.op || t('处理')) };
      a.outgoing.push(edge);
      b.incoming.push(edge);
      links.push(edge);
    }
  }
  const rows = [...byId.values()];
  for (const row of rows) row.remaining = row.incoming.length;
  const queue = rows.filter(row => !row.remaining);
  for (const a of queue) {
    for (const { b } of a.outgoing) {
      b.depth = Math.max(b.depth, a.depth + 1);
      if (!--b.remaining) queue.push(b);
    }
  }
  // An auxiliary source added later (for example a star layer) belongs near its first use.
  for (const r of rows) {
    if (!r.incoming.length && r.outgoing.length) {
      r.depth = Math.max(0, Math.min(...r.outgoing.map(e => e.b.depth)) - 1);
    }
  }
  const layers = [];
  for (const row of rows) (layers[row.depth] ||= []).push(row);
  return { rows, links, layers: layers.filter(Boolean) };
}

function layout(layers, width, height, positions, cols) {
  if (!layers.length) return 0;
  // Fold long chains, retaining a common column for the inputs of a merge.
  if (!cols && !positions.size && width>640 && (layers.length>=4||layers.flat().length>=8)) {
    // Keep a long dependency chain readable. Park short side branches beside their joins.
    const list=layers.flat();
    const chain=[];
    let tip=layers.at(-1).find(x=>x.incoming.length);
    while(tip){
      chain.unshift(tip);
      tip=tip.incoming.map(e=>e.a).sort((a,b)=>b.depth-a.depth||b.incoming.length-a.incoming.length)[0];
    }
    if(list.length<=35){
      const n=list.length;
      let best=0;
      for(let k=2;k<=Math.min(n,7);k++){
        const z=Math.min((width-44)/((k-1)*DX+W),(height-40)/((Math.ceil(n/k)-1)*DY+H));
        if(z>best){best=z;cols=k}
      }
      const cells=Array.from({length:Math.ceil(n/cols)*cols},(_,i)=>{
        const y=Math.floor(i/cols),x=y%2?cols-1-i%cols:i%cols;
        return point(x*DX,y*DY);
      });
      for(const r of chain)positions.set(r.id,cells.shift());
      const neighbors=r=>[...r.incoming.map(e=>e.a),...r.outgoing.map(e=>e.b)];
      const other=list.filter(r=>!positions.has(r.id));
      const priority=r=>neighbors(r).filter(p=>positions.has(p.id)).length*100+neighbors(r).length;
      while(other.length){
        other.sort((a,b)=>priority(b)-priority(a));
        const r=other.shift();
        const links=[...r.incoming.map(e=>e.a),...r.outgoing.map(e=>e.b)].map(a=>positions.get(a.id)).filter(Boolean);
        const score=c=>links.reduce((s,p)=>s+length(c,p),0);
        cells.sort((a,b)=>score(a)-score(b));
        positions.set(r.id,cells.shift());
      }
      // Local swaps shorten remote edges without moving the principal chain.
      const movable=list.filter(r=>!chain.includes(r));
      const cost=r=>neighbors(r).reduce((s,p)=>{
        const a=positions.get(r.id),b=positions.get(p.id);
        const dx=Math.abs(a.x-b.x)/DX,dy=Math.abs(a.y-b.y)/DY;
        return s+dx+dy+(dx&&dy ? .65 : 0)+(Math.max(dx,dy)>1?1:0);
      },0);
      for(let pass=0;pass<3;pass++)for(let i=0;i<movable.length;i++)for(let j=i+1;j<movable.length;j++){
        const a=movable[i],b=movable[j],p=positions.get(a.id),q=positions.get(b.id);
        const before=cost(a)+cost(b);
        positions.set(a.id,q);positions.set(b.id,p);
        if(cost(a)+cost(b)>=before){positions.set(a.id,p);positions.set(b.id,q)}
      }
      return cols;
    }
  }
  if (!cols) {
    const n = layers.reduce((sum, layer) => sum + layer.length, 0);
    cols = width < 580 ? 1 : clamp(Math.round(Math.sqrt(n * width * DY / (height * DX))), 3, 7);
  }
  const placed = [...positions.values()];
  for (let start = 0, y = 0; start < layers.length; start += cols) {
    const band = layers.slice(start, start + cols);
    const reverse = (start / cols) % 2 === 1;
    const count = Math.max(...band.map(layer => layer.length));
    band.forEach((layer, i) => {
      layer.forEach((row, j) => {
        if (positions.has(row.id)) return;
        const p = cols === 1
          ? point((j - (layer.length - 1) / 2) * DX, y)
          : point((reverse ? cols - 1 - i : i) * DX, y + (j + (count - layer.length) / 2) * DY);
        // A new event must never displace a card the user has already positioned.
        while (placed.some(q => Math.abs(q.x - p.x) < W + 26 && Math.abs(q.y - p.y) < H + 38)) p.y += DY;
        placed.push(p);
        positions.set(row.id, p);
      });
    });
    y += (cols === 1 ? 1 : count) * DY;
  }
  return cols;
}

function bounds(list) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of list) {
    x = Math.min(x, p.x); y = Math.min(y, p.y);
    right = Math.max(right, p.x + (p.w || 0));
    bottom = Math.max(bottom, p.y + (p.h || 0));
  }
  return { x, y, w: right - x, h: bottom - y };
}

const intersects = (a, b, pad = 0) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad &&
  a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

function compact(points) {
  const path = [];
  for (const p of points) {
    if (path.length && length(path.at(-1), p) < 0.01) continue;
    const a = path.at(-2), b = path.at(-1);
    if (a && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) path.pop();
    path.push(p);
  }
  return path;
}

function drawPath(points) {
  const [start] = points;
  let d = 'M ' + start.x + ' ' + start.y;
  for (let i = 1; i < points.length; ++i) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    if (!c) return d + ' L ' + b.x + ' ' + b.y;
    const r = Math.min(15, length(a, b) / 2, length(b, c) / 2);
    d += ' L ' + (b.x + Math.sign(a.x - b.x) * r) + ' ' + (b.y + Math.sign(a.y - b.y) * r);
    d += ' Q ' + b.x + ' ' + b.y + ' ' + (b.x + Math.sign(c.x - b.x) * r) + ' ' + (b.y + Math.sign(c.y - b.y) * r);
  }
  return d;
}

// Try short direct connectors before outside lanes. Test both the path and the
// operation label against the whole board, including previously placed labels.
function route(edge, cards, labels, occupied) {
  const a = edge.a.box, b = edge.b.box;
  const dx = b.x - a.x, dy = b.y - a.y;
  const sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1;
  const ax = a.x + W / 2, bx = b.x + W / 2, ay = a.y + H / 2, by = b.y + H / 2;
  const fan = list => (list.indexOf(edge) - (list.length - 1) / 2) * Math.min(19, 112 / list.length);
  const out = fan(edge.a.outgoing), into = fan(edge.b.incoming);
  let best;
  const labelWidth = clamp(38 + [...edge.op].reduce((s, c) => s + (c.charCodeAt(0) > 255 ? 13 : 8), 0), 58, 158);

  function test(raw) {
    const path = compact(raw);
    if (path.length < 2) return;
    let score = 20 * (path.length - 2), distance = 0;
    const segments = [];
    for (let i = 1; i < path.length; ++i) {
      const p = path[i - 1], q = path[i];
      const line = bounds([p, q]);
      segments.push(line);
      distance += length(p, q);
      for (const card of cards) {
        if ((card === a && i === 1) || (card === b && i === path.length - 1)) continue;
        if (intersects(line, card, 10)) score += 9000;
      }
      for (const box of labels) if (intersects(line, box, 4)) score += 1800;
      for (const used of occupied) {
        if (intersects(line, used, 4)) score += (line.w === 0) === (used.w === 0) ? 130 : 17;
      }
    }
    score += distance;
    if (best && best.score <= score) return;
    let chosen;
    for (const f of [0.5, 0.33, 0.67, 0.2, 0.8]) {
      let rem = distance * f;
      for (let i = 1; i < path.length; ++i) {
        const p = path[i - 1], q = path[i], size = length(p, q);
        if (rem > size) { rem -= size; continue; }
        const x = p.x + (q.x - p.x) * rem / size, y = p.y + (q.y - p.y) * rem / size;
        const box = { x: x - labelWidth / 2, y: y - 13, w: labelWidth, h: 26 };
        let cost = Math.abs(f - 0.5) * 100;
        if (cards.some(c => intersects(box, c, 9))) cost += 5000;
        if (labels.some(c => intersects(box, c, 7))) cost += 4000;
        if (occupied.some(c => intersects(box, c, 4))) cost += 600;
        if (!chosen || cost < chosen.cost) chosen = { cost, box };
        break;
      }
      if (chosen?.cost === 0) break;
    }
    if (chosen && (!best || best.score > score + chosen.cost)) {
      best = { path, segments, box: chosen.box, score: score + chosen.cost };
    }
  }
  if (Math.abs(dx) > W + 32) {
    const p = point(ax + sx * (W / 2 + 2), ay + out);
    const q = point(bx - sx * (W / 2 + 5), by + into);
    for (const ratio of [0.5, 0.32, 0.68]) {
      const x = p.x + (q.x - p.x) * ratio;
      test([p, point(x, p.y), point(x, q.y), q]);
    }
  }
  if (Math.abs(dy) > H + 32) {
    const p = point(ax + out, ay + sy * (H / 2 + 2));
    const q = point(bx + into, by - sy * (H / 2 + 5));
    for (const ratio of [0.5, 0.34, 0.66]) {
      const y = p.y + (q.y - p.y) * ratio;
      test([p, point(p.x, y), point(q.x, y), q]);
    }
  }
  if (!best || best.score > Math.abs(dx) + Math.abs(dy) + 100) {
    const region = bounds([a, b]);
    const all = bounds(cards);
    for (const side of [-1, 1]) {
      if (Math.abs(dx) > 10 || Math.abs(dy) <= 10) {
        const p = point(ax + out, ay + side * (H / 2 + 2));
        const q = point(bx + into, by + side * (H / 2 + 5));
        for (const rect of [region, all]) {
          const y = (side < 0 ? rect.y : rect.y + rect.h) + side * (48 + out / 4);
          test([p, point(p.x, y), point(q.x, y), q]);
        }
      }
      if (Math.abs(dy) > 10) {
        const p = point(ax + side * (W / 2 + 2), ay + out);
        const q = point(bx + side * (W / 2 + 5), by + into);
        for (const rect of [region, all]) {
          const x = (side < 0 ? rect.x : rect.x + rect.w) + side * (88 + out / 4);
          test([p, point(x, p.y), point(x, q.y), q]);
        }
      }
    }
    // Long links from a shared input may need to enter both an inter-column
    // and an inter-row lane, especially after a user repositions a card.
    if (!best || best.score > Math.abs(dx) + Math.abs(dy) + 1450) {
      const lanes = [a.y - 44, a.y + H + 44, b.y - 44, b.y + H + 44,
        all.y - 54, all.y + all.h + 54];
      for (const left of [-1, 1]) for (const right of [-1, 1]) {
        const p = point(ax + left * (W / 2 + 2), ay + out);
        const q = point(bx + right * (W / 2 + 5), by + into);
        const x1 = p.x + left * (51 + out / 3), x2 = q.x + right * (50 + into / 3);
        for (const lane of lanes) {
          const y = lane + out / 5;
          test([p, point(x1, p.y), point(x1, y), point(x2, y), point(x2, q.y), q]);
        }
      }
    }
  }
  return best;
}

const svgNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

const icons = {
  star: 'M12 2.4 15 8.6l6.9 1-5 4.8 1.2 6.9L12 18l-6.1 3.3 1.2-6.9-5-4.8 6.9-1Z',
  fit: 'M3 9V4h6m6 0h6v5m0 6v5h-6m-6 0H3v-5M8 9h8v6H8z',
  tidy: 'M3 4h6v6H3zM15 14h6v6h-6zM9 7h7a2 2 0 012 2v5M6 10v7h5',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  open: 'M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7',
  image: 'M3 4h18v16H3zM3 16l5-5 6 6 3-3 4 4M15 8h1',
};
function icon(name) {
  const el = svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  el.append(svg('path', { d: icons[name] }));
  return el;
}
function element(tag, cls, parent, text) {
  const el = document.createElement(tag);
  if (cls) el.className = 'pif-' + cls;
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

export function createFlow(container, onPreview, onStar) {
  const root = element('div', 'root', container);
  const viewport = element('div', 'viewport', root);
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', t('图像处理流程。方向键移动，按加减键缩放，按 0 适应窗口。'));
  const board = element('div', 'board', viewport);
  const wires = svg('svg', { class: 'pif-wires', width: 1, height: 1, 'aria-hidden': 'true' });
  const markerId = 'pif-tip-' + (++sequence);
  const marker = svg('marker', { id: markerId, viewBox: '0 0 12 12', refX: 11, refY: 6,
    markerWidth: 12, markerHeight: 12, orient: 'auto', markerUnits: 'userSpaceOnUse' });
  marker.append(svg('path', { d: 'M1 1 11 6 1 11 3 6Z', fill: '#78dac7' }));
  const defs = svg('defs', {});
  defs.append(marker);
  const paths = svg('g', {});
  wires.append(defs, paths);
  board.append(wires);
  const chips = element('div', 'chips', board);
  const empty = element('div', 'empty', root, t('等待图像节点'));
  const controls = element('div', 'controls', root);
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', t('流程图视图'));
  const hint = element('div', 'hint', root, t('拖动节点或画布 · 滚轮或双指缩放 · 点击看大图'));

  const cards = new Map(), pointers = new Map();
  let graph = graphOf([]), positions = new Map(), cols = 0, jobKey = null;
  let camera = null, area = null, width = 0, height = 0, gesture = null;
  let dragging = false, frame = 0, storeTimer = 0, needsFit = false;
  const life = new AbortController();
  const listen = (el, type, fn, config = {}) => el.addEventListener(type, fn, { ...config, signal: life.signal });
  function tool(name, title, fn, caption) {
    const b = element('button', name, controls);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    if (icons[name]) b.append(icon(name));
    if (caption) element('span', '', b, caption);
    listen(b, 'click', fn);
    return b;
  }
  tool('minus', t('缩小'), () => zoom(1 / 1.22));
  const pct = tool('pct', t('还原为 100%'), () => zoom(1 / (camera?.z || 1)));
  pct.textContent = '100%';
  tool('plus', t('放大'), () => zoom(1.22));
  element('span', 'divider', controls);
  tool('fit', t('适应窗口 (0)'), () => fit(), t('适应'));
  const tidy=tool('tidy',t('选择整理方式'),()=>showMenu(menu.hidden),t('整理 ▴'));
  const menu=element('div','arrange',controls);
  menu.hidden=true;
  tidy.setAttribute('aria-expanded','false');
  function showMenu(show){
    menu.hidden=!show;
    tidy.setAttribute('aria-expanded',String(show));
  }
  function arrange(order) {
    showMenu(false);
    if(!graph.rows.length)return;
    positions.clear();
    ordered=order;
    cols=order?orderedLayers(graph,positions,DX,DY):compactGrid(graph,width,height,positions,W,H,DX,DY);
    connect();
    fit(order);
    persist();
  }
  for(const [caption,detail,order] of [[t('全部放下'),t('紧凑排布，完整显示'),false],[t('按流程排列'),t('输入到输出，从左到右'),true]]){
    const b=element('button','option',menu);
    b.type='button';
    element('strong','',b,caption);element('small','',b,detail);
    listen(b,'click',()=>arrange(order));
  }
  listen(document,'pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!tidy.contains(e.target))showMenu(false)});
  listen(document,'keydown',e=>{if(e.key==='Escape'&&!menu.hidden){showMenu(false);tidy.focus();}});
  let ephemeral=false,ordered=false;

  function save() {
    clearTimeout(storeTimer);
    if (ephemeral || !jobKey || !camera || !positions.size) return;
    try {
      localStorage.setItem(jobKey, JSON.stringify({ camera, cols, ordered, nodes: [...positions] }));
    } catch { /* Layout remains available in memory when storage is disabled. */ }
  }
  function persist() {
    clearTimeout(storeTimer);
    storeTimer = setTimeout(save, 180);
  }
  function restore(initial) {
    positions = new Map();
    cols = 0;
    camera = null;
    ordered = false;
    try {
      const saved = initial || (ephemeral?null:JSON.parse(localStorage.getItem(jobKey)));
      if (!saved) return;
      ordered = saved.ordered === true;
      const valid = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
      for (const [id, p] of saved.nodes || []) if (valid(p)) positions.set(id, point(p.x, p.y));
      if (valid(saved.camera) && saved.camera.z >= 0.03 && saved.camera.z <= 3.5) camera = saved.camera;
      if (Number.isInteger(saved.cols) && saved.cols >= 1 && saved.cols <= 2048) cols = saved.cols;
    } catch { /* Ignore missing or invalid saved data. */ }
  }

  function updateCard(row, highlight, starred) {
    let card = cards.get(row.id);
    if (!card) {
      const el = element('button', 'node', board);
      el.type = 'button';
      el.dataset.flowNode = row.id;
      const thumb = element('span', 'thumb', el);
      const fallback = element('span', 'fallback', thumb);
      fallback.append(icon('image'));
      const message = element('span', '', fallback);
      const img = element('img', 'photo', thumb);
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      img.onerror = () => { img.hidden = true; message.textContent = t('缩略图暂不可用'); };
      const expand = element('span', 'expand', thumb);
      expand.append(icon('open'));
      const flag = element('span','flag',thumb);
      flag.setAttribute('aria-hidden','true');
      const foot = element('span', 'foot', el);
      const dot = element('span', 'state', foot);
      const name = element('span', 'name', foot);
      const badge=element('span','tag',thumb);
      const maskTag=element('span','tag pif-mask-info',thumb);
      maskTag.classList.add('pif-mask-info');
      img.onload=()=>{img.hidden=false};
      const star=element('button','star',board);
      star.type='button';star.append(icon('star'));
      star.dataset.star=row.id;
      card = { el, star, img, name, dot, message, expand, badge, maskTag, flag };
      cards.set(row.id, card);
    }
    const n = row.node;
    const state = n.status || (n.src ? 'done' : 'waiting');
    const status = { done: t('已完成'), waiting: t('等待处理'), running: t('处理中'), error: t('处理失败') }[state] || t('等待处理');
    card.node = n;
    card.star.hidden=!onStar||n.status==='error'||n.status==='waiting'||n.status==='running';
    card.star.setAttribute('aria-pressed',String(starred));
    card.star.title=starred?t('取消星标，恢复全图'):t('显示通往此图的路线');
    card.star.setAttribute('aria-label',card.star.title+' · '+(n.name||row.id));
    card.el.dataset.state = state;
    card.el.classList.toggle('pif-dimmed', !!n.dimmed);
    card.flag.hidden = !highlight;
    card.flag.textContent = highlight || '';
    if(highlight)card.el.setAttribute('aria-current','step');
    else card.el.removeAttribute('aria-current');
    card.dot.title = status;
    card.name.textContent = n.name || row.id;
    card.badge.hidden=!n.process;
    card.badge.textContent=processName(n)||'';
    card.badge.title=processName(n)||'';
    if(n.process)decorate(card.badge,n);
    card.maskTag.hidden=!n.mask||!!n.mask.currentOnly;
    card.maskTag.textContent=n.mask?'◩ '+n.mask.name+(n.mask.inverted?' ↺':''):'';
    card.el.title = card.name.textContent + ' · ' + status + (n.process?' · '+n.origin+' · '+n.process+t(' · 查看参数'):n.src?t(' · 点击预览'):'');
    card.el.setAttribute('aria-label', (highlight ? highlight+' · ' : '')+card.el.title);
    if (card.src !== n.src) {
      card.src = n.src;
      card.img.hidden = !n.src;
      if (n.src) card.img.src = n.src;
      else card.img.removeAttribute('src');
    }
    if (!n.src) card.img.hidden = true;
    card.expand.hidden = !n.src;
    card.message.textContent = ephemeral&&!n.src?t('未附缩略图'):n.src ? t('载入缩略图') : n.process?t('无独立预览 · 查看参数'):status;
  }

  function connect() {
    const rects = graph.rows.map(r => {
      const p = positions.get(r.id);
      const card=cards.get(r.id);
      card.el.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)';
      card.star.style.left=p.x+6+'px';card.star.style.top=p.y+6+'px';
      return r.box = { ...p, w: W, h: H };
    });
    const labels = [], occupied = [], points = [];
    const lineFragment = document.createDocumentFragment(), labelFragment = document.createDocumentFragment();
    const span = e => length(e.a.box, e.b.box);
    for (const edge of graph.links.slice().sort((a, b) => span(a) - span(b))) {
      const link = route(edge, rects, labels, occupied);
      if (!link) continue;
      labels.push(link.box);
      occupied.push(...link.segments);
      points.push(...link.path);
      const line = svg('path', { d: drawPath(link.path), 'marker-end': 'url(#' + markerId + ')',
        class: edge.mask?'pif-line mask-line':'pif-line', 'data-state': edge.b.node.status || 'done' });
      lineFragment.append(line);
      const chip = element('span', 'chip', labelFragment, edge.op);
      if (edge.a.node.dimmed || edge.b.node.dimmed ||
          (edge.mask && edge.b.node.dimmed === false && edge.b.node.mask?.enabled === false)) {
        line.classList.add('pif-dimmed');
        chip.classList.add('pif-dimmed');
      }
      const { x, y, w } = link.box;
      chip.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px';
      if(edge.op.length>15){
        chip.classList.add('long');
        chip.textContent=edge.op.replace(/([a-z])([A-Z])/g,'$1\u200B$2');
      }
      if(edge.mask)chip.classList.add('mask-chip');
      else {
        const txt=document.createElement('span');
        txt.textContent=chip.textContent;chip.replaceChildren(txt);
        decorate(chip,edge.b.node.process?edge.b.node:{process:edge.op});
      }
      chip.title = [edge.a.node.name, edge.op, edge.b.node.name].join(' → ');
      chip.setAttribute('aria-label', chip.title);
    }
    paths.replaceChildren(lineFragment);
    chips.replaceChildren(labelFragment);
    area = rects.length ? bounds([...rects, ...points, ...labels]) : null;
  }
  function paint() {
    if (!camera) return;
    const { x, y, z } = camera;
    board.style.setProperty('--pif-star-scale',clamp(.92/z,.8,2.6));
    board.style.setProperty('--pif-ring',clamp(2.6/z,2,8)+'px');
    board.style.setProperty('--pif-flag-scale',clamp(.88/z,1,1.4));
    const tx = width / 2 - x * z, ty = height / 2 - y * z;
    board.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + z + ')';
    const gap = 24 * z * 2 ** Math.round(Math.log2(1 / z));
    viewport.style.backgroundSize = gap + 'px ' + gap + 'px';
    viewport.style.backgroundPosition = tx + 'px ' + ty + 'px';
    pct.textContent = Math.round(z * 100) + '%';
  }
  function fit(initial = false) {
    if (!area || !width || !height || !viewport.clientWidth) { needsFit = true; return; }
    const z = clamp(Math.min((width - 44) / area.w, (height - 38) / area.h), 0.03, 1.1);
    camera = { x: area.x + area.w / 2, y: area.y + area.h / 2, z };
    // If the entire job would be unreadable, start near the active step. The
    // explicit Fit command always shows the complete graph.
    if (initial && z < (ordered ? .65 : width<580 ? .65 : graph.rows.length<=35 ? .36 : .51)) {
      const focus=graph.rows.find(r=>cards.get(r.id).el.classList.contains('pif-selected')) || graph.rows.find(r=>r.node.focus);
      const active = focus || graph.rows.find(r=>cards.get(r.id).el.hasAttribute('aria-current')) ||
        graph.rows.find(r => r.node.status === 'running') || graph.rows[0];
      camera.z = Math.max(0.65, Math.min(width < 580 ? 0.94 : 0.75, (width - 24) / W));
      const halfW = (width / 2 - 18) / camera.z, halfH = (height / 2 - 18) / camera.z;
      if(focus&&width<580){camera.x=focus.box.x+W/2;camera.y=focus.box.y+H/2;}
      else if (halfW * 2 < area.w) camera.x = clamp(active.box.x + W / 2, area.x + halfW, area.x + area.w - halfW);
      if (halfH * 2 < area.h) camera.y = clamp(active.box.y + H / 2, area.y + halfH, area.y + area.h - halfH);
    }
    needsFit = false;
    paint();
    persist();
  }
  function refresh() {
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    width = viewport.clientWidth;
    height = Math.max(1, viewport.clientHeight - controls.offsetHeight - 24);
    if (!graph.rows.length) return;
    if(ordered){
      for(const r of graph.rows)if(!positions.has(r.id)){
        const p=point(r.depth*DX,0);
        while([...positions.values()].some(q=>Math.abs(p.x-q.x)<W+26&&Math.abs(p.y-q.y)<H+38))p.y+=DY;
        positions.set(r.id,p);
      }
    }else cols = layout(graph.layers, width, height, positions, cols);
    connect();
    if (needsFit || !camera) fit(!needsFit);
    else paint();
  }
  function update(job) {
    hint.textContent=job?.temporary?t('已导入的流程图 · 点击查看节点 · 拖动排布'):job?.deep?t('点击节点查看进程与蒙版 · 拖动排布 · 滚轮缩放'):t('拖动节点或画布 · 滚轮或双指缩放 · 点击看大图');
    empty.textContent=job?.deep?t('等待逐次 Process 记录'):t('等待 AI 整理总览图');
    const key = job?.id == null ? null : 'pi-moniter:flow:1:' + keyOf(job.id);
    if (key !== jobKey) {
      save();
      jobKey = key;
      pointers.clear(); gesture = null; needsFit = false;
      viewport.classList.remove('pif-grabbing');
      ephemeral=!!job?.temporary;
      restore(job?.initial);
      if(job?.initial)needsFit=true;
    }
    graph = graphOf(job?.nodes || []);
    const present = new Set(graph.rows.map(r => r.id));
    for (const [id, card] of cards) {
      if (!present.has(id)) { card.el.remove(); card.star.remove(); cards.delete(id); }
    }
    for (const row of graph.rows) updateCard(row, row.id===job.highlightId ? job.highlightLabel : '',row.id===job.starId);
    empty.hidden = !!graph.rows.length;
    controls.hidden = hint.hidden = !graph.rows.length;
    if (!graph.rows.length) { paths.replaceChildren(); chips.replaceChildren(); area = null; return; }
    refresh();
  }

  function zoom(factor, x = width / 2, y = height / 2) {
    if (!camera) return;
    const z = clamp(camera.z * factor, 0.03, 3.5);
    camera.x += (x - width / 2) * (1 / camera.z - 1 / z);
    camera.y += (y - height / 2) * (1 / camera.z - 1 / z);
    camera.z = z;
    paint(); persist();
  }
  function local(e) {
    const rect = viewport.getBoundingClientRect();
    return point(e.clientX - rect.left, e.clientY - rect.top);
  }
  function pinch() {
    const [p, q] = pointers.values();
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, d: Math.max(1, Math.hypot(p.x - q.x, p.y - q.y)) };
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (graph.rows.length && viewport.clientWidth) connect(); });
  }
  listen(viewport, 'pointerdown', e => {
    if (!camera || !area || e.button > 1 || e.target.closest('.pif-star')) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    const el = e.target.closest('.pif-node');
    (e.target.closest('.pif-expand') || el || viewport).setPointerCapture(e.pointerId);
    if (pointers.size >= 2) {
      dragging = true;
      gesture = { pinch: pinch(), origin: { ...camera } };
    } else {
      dragging = false;
      const id = e.button === 0 ? el?.dataset.flowNode : undefined;
      gesture = { start: p, id, origin: { ...(positions.get(id) || camera) } };
    }
  });
  listen(viewport, 'pointermove', e => {
    if (!gesture || !pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    const { start, id, origin } = gesture;
    if (gesture.pinch) {
      const from = gesture.pinch, to = pinch();
      camera.z = clamp(origin.z * to.d / from.d, 0.03, 3.5);
      camera.x = origin.x + (from.x - width / 2) / origin.z - (to.x - width / 2) / camera.z;
      camera.y = origin.y + (from.y - height / 2) / origin.z - (to.y - height / 2) / camera.z;
      paint();
      return;
    }
    const dx = p.x - start.x, dy = p.y - start.y;
    if (!dragging && Math.hypot(dx, dy) < 4) return;
    dragging = true;
    viewport.classList.add('pif-grabbing');
    if (id != null) {
      positions.set(id, point(origin.x + dx / camera.z, origin.y + dy / camera.z));
      schedule();
    } else {
      camera.x = origin.x - dx / camera.z;
      camera.y = origin.y - dy / camera.z;
      paint();
    }
  });
  function release(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size > 1) gesture = { pinch: pinch(), origin: { ...camera } };
    else if (pointers.size) gesture = { start: pointers.values().next().value, origin: { ...camera } };
    else {
      viewport.classList.remove('pif-grabbing');
      gesture = null;
      persist();
    }
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(viewport, name, release);
  listen(viewport, 'click', e => {
    const star=e.target.closest('.pif-star');
    if(star){onStar?.(star.dataset.star);return;}
    if (dragging && e.detail) return;
    const id = e.target.closest('.pif-node')?.dataset.flowNode;
    const node = cards.get(id)?.node;
    if (node?.src||node?.process||ephemeral&&node) onPreview?.(node.id,!!e.target.closest('.pif-expand'));
  });
  listen(viewport, 'wheel', e => {
    if (!camera || !area) return;
    e.preventDefault();
    const p = local(e);
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? height : 1;
    if (!e.ctrlKey && !e.metaKey && (e.shiftKey || Math.abs(e.deltaX) > 0)) {
      camera.x += (e.deltaX || e.deltaY) * unit / camera.z;
      camera.y += (e.shiftKey ? 0 : e.deltaY) * unit / camera.z;
      paint(); persist();
    } else {
      zoom(Math.exp(clamp(-e.deltaY * unit * (e.ctrlKey ? 0.012 : 0.002), -0.6, 0.6)), p.x, p.y);
    }
  }, { passive: false });
  listen(viewport, 'keydown', e => {
    if (!camera || e.ctrlKey || e.altKey || e.metaKey) return;
    const dirs = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (e.key === '0') fit();
    else if (e.key === '+' || e.key === '=') zoom(1.22);
    else if (e.key === '-') zoom(1 / 1.22);
    else if (Object.hasOwn(dirs, e.key)) {
      const [dx, dy] = dirs[e.key];
      const id = e.target.closest('.pif-node')?.dataset.flowNode;
      const p = positions.get(id) || camera, step = (e.shiftKey ? 64 : 16) / camera.z;
      p.x += dx * step; p.y += dy * step;
      if (p === camera) paint(); else schedule();
      persist();
    } else return;
    e.preventDefault();
  });
  listen(window, 'pagehide', save);
  const observer = new ResizeObserver(refresh);
  observer.observe(viewport);
  update(null);
  return {
    update, fit: () => fit(),
    snapshot(){
      return {cols,ordered,nodes:graph.rows.map(r=>({...r.node,x:positions.get(r.id)?.x||0,y:positions.get(r.id)?.y||0}))};
    },
    mark(id,center=false) {
      for(const [key,c] of cards)c.el.classList.toggle('pif-selected',key===id);
      const p=positions.get(id);
      if(center&&camera&&p){
        camera.x=p.x+W/2;camera.y=p.y+H/2;
        if(camera.z<.45)camera.z=.82;
        paint();persist();
      }
    },
    destroy() {
      save();
      life.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      root.remove();
      cards.clear();
      pointers.clear();
    },
  };
}
