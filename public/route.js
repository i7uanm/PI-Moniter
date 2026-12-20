import {t} from './i18n.js';
function upstream(roots, all, includeDisabled = false) {
  const keep = new Set();
  const stack = [...roots];
  while (stack.length) {
    const row = stack.pop();
    if (keep.has(row.id)) continue;
    keep.add(row.id);
    for (const parent of row.parents || []) {
      if (!includeDisabled && parent.mask && row.mask?.enabled === false) continue;
      const source = all.get(parent.id);
      if (source) stack.push(source);
    }
  }
  return keep;
}

const complete = row => !row.status || row.status === 'done';
// Records are appended in capture order. Several can share the same timestamp.
export function routeInfo(rows, all, requested) {
  const latest = rows.findLast(row => complete(row) && row.src);
  const automatic = latest || rows.findLast(complete);
  const target = rows.find(row => row.id === requested && complete(row)) || automatic;
  return { latest, automatic, target, keep: upstream(target ? [target] : [], all) };
}

// An explicitly linked external composite is an image, never a PI call.
export function outputRows(job, calls) {
  const image = job.nodes.findLast(n => complete(n) && n.src);
  if (job.status !== 'done' || !image?.processInputs?.length ||
      !/^v[1-9]\d* final\b/.test(image.name) ||
      !image.processInputs.every(p => calls.some(c => c.id === p.id && complete(c))) ||
      !image.processInputs.some(p => p.id === calls.at(-1)?.id)) return calls;
  return [...calls, {...image, parents:image.processInputs}];
}

export function routeNodes(rows, all, { keep, dim }) {
  // The process view includes only those overview images used by its calls.
  const visible = dim ? upstream(rows, all, true) : keep;
  return [...all.values()].filter(n => visible.has(n.id)).map(n => ({
    ...n, dimmed: !keep.has(n.id),
    parents: n.mask?.enabled === false && !dim ? n.parents.filter(p => !p.mask) : n.parents
  }));
}

export function createRouteSettings(onChange) {
  const root = document.getElementById('routeSettings');
  const button = root.querySelector('#routeButton'), panel = root.querySelector('#routePanel');
  const clear = document.getElementById('showAll');
  const styles = root.querySelectorAll('input[name="routeStyle"]');
  const life = new AbortController();
  const options = { signal: life.signal };
  let key, style = 'hide';
  try { if(localStorage.getItem('pi-moniter:branch-style')==='dim')style='dim'; } catch {}
  function open(show) {
    panel.hidden = !show;
    button.setAttribute('aria-expanded', String(show));
  }
  button.addEventListener('click', () => open(panel.hidden), options);
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !root.contains(e.target)) open(false);
  }, options);
  document.addEventListener('focusin', e => {
    if (!panel.hidden && !root.contains(e.target)) open(false);
  }, options);
  document.addEventListener('keydown', e => {
    if (!panel.hidden && e.key === 'Escape') {
      open(false);
      button.focus();
    }
  }, options);
  const targets = new Map();
  for (const radio of styles) radio.addEventListener('change', () => {
    if (!radio.checked) return;
    style = radio.value;
    try { localStorage.setItem('pi-moniter:branch-style',style); } catch {}
    onChange(false);
  }, options);
  function update(jobId, deep, rows, all, initial) {
    const next = jobId + (deep ? ':process' : ':general');
    if (key !== next) {
      open(false);
      key = next;
      if(initial && !targets.has(key))targets.set(key,initial);
    }
    const latest=rows.findLast(row=>complete(row)&&row.src);
    const target=all.get(targets.get(key));
    if(!target)targets.delete(key);
    const keep=upstream(target?[target]:[],all);
    const count=rows.filter(n=>(!deep||n.process)&&keep.has(n.id)).length;
    for(const radio of styles)radio.checked=radio.value===style;
    clear.hidden=!target;
    clear.title=target?t('当前终点 · ')+(target.name||target.id)+t(' · 点击恢复全图'):'';
    return {latest,target,keep,dim:!!target&&style==='dim',count};
  }
  function star(id) {
    if(!id||targets.get(key)===id)targets.delete(key);
    else targets.set(key,id);
    onChange(!!targets.get(key));
  }
  clear.addEventListener('click',()=>star(null),options);
  return {update,star,disable:()=>targets.delete(key),destroy(){open(false);life.abort();}};
}
