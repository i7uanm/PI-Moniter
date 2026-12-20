import {t} from './i18n.js';
// Display one strip at native resolution. XISF data is planar Float32, never a JPEG.
export function displayStrip(values, pixels, channels, display) {
  if (values.length !== pixels * channels || ![1, 3].includes(channels)) throw Error(t('像素长度不匹配'));
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let c = 0; c < channels; ++c) {
    const curve = display?.[c];
    const start = c * pixels;
    for (let i = 0, p = c; i < pixels; ++i, p += 4) {
      let v = values[start + i];
      if (curve) {
        const t = Math.max(0, v - curve[0]);
        v = t / (t + curve[1]);
      }
      rgba[p] = Math.round(v * 255);
    }
  }
  for (let p = 0; p < rgba.length; p += 4) {
    if (channels === 1) rgba[p+1] = rgba[p+2] = rgba[p];
    rgba[p+3] = 255;
  }
  return rgba;
}

export function originalPairs(nodes, pairs, input) {
  const base = nodes.get(input);
  const added = [], used = new Set(), finals = [];
  for (const [id, node] of nodes) {
    if (!node.original || id === input) continue;
    const final = /^(?:(?:总览|Overview) · )?((?:v[1-9]\d*\s+)?final)\b/i.exec(node.name);
    if (!final && !/(^|[_-])final$/i.test(id)) continue;
    finals.push(id);
    if (!base?.original) continue;
    const existing = pairs.find(p => p.a === input && p.b === id);
    if (existing) used.add(existing);
    const label = final?.[1] || id;
    const title = /(?:原始|Original) RGB/i.test(base.name) ? t('原始 RGB') : t('原始图');
    added.unshift({id: existing?.id ?? 'original-' + id, name: title + ' / ' + label, a: input, b: id});
  }
  if (!base?.original && finals.length) {
    // Prefer a recorded comparison if no original input is known for this job.
    const b = finals.at(-1);
    const pair = pairs.findLast(p => p.b === b || p.a === b);
    if (pair) return [pair, ...pairs.filter(p => p !== pair)];
    const a = finals.at(-2);
    if (a) added.push({id: 'original-' + b, a, b});
  }
  return [...added, ...pairs.filter(p => !used.has(p))];
}

export async function drawOriginal(canvas, url, info, signal, progress) {
  if (info.unavailable) throw Error(t('原图不可用'));
  canvas.width = info.width;
  canvas.height = info.height;
  const ctx = canvas.getContext('2d', {alpha: false, willReadFrequently: true});
  if (!ctx) throw Error(t('无法创建全分辨率画布'));
  const reader = new Worker(new URL('./original-reader.js', import.meta.url), {type: 'module'});
  try {
    await new Promise((resolve, reject) => {
      signal.onabort = () => reject(signal.reason);
      reader.onerror = () => reject(Error(t('读取原图失败')));
      reader.onmessage = ({data}) => {
        try {
          if (data.error) throw Error(data.error);
          const {rgba, y, height} = data;
          ctx.putImageData(new ImageData(rgba, info.width, height), 0, y);
          progress(Math.floor((y + height) * 100 / info.height));
          if (y + height === info.height) resolve();
          else reader.postMessage({url, info, y: y + height});
        } catch (e) { reject(e); }
      };
      reader.postMessage({url, info, y: 0});
    });
  } finally {
    signal.onabort = null;
    reader.terminate();
  }
}

// One outstanding strip per side bounds temporary memory. Termination cancels
// pending fetches when changing selections or leaving this task.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({data: {url, info, y}}) => {
    try {
      const {width, channels, version, rows, display} = info;
      const height = Math.min(rows, info.height - y);
      const response = await fetch(url + '?' + new URLSearchParams({row: y, v: version}), {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) throw Error(t('读取原图失败'));
      const values = new Float32Array(await response.arrayBuffer());
      const rgba = displayStrip(values, width * height, channels, display);
      self.postMessage({rgba, y, height}, [rgba.buffer]);
    } catch { self.postMessage({error: t('无法读取原图')}); }
  };
}
