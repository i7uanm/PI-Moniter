#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import {validCode} from './source.mjs';
import {isFinal,registerFinal} from './originals.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dirname, extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { crc32, inflateSync } from 'node:zlib';

const usage = `用法  node pi.mjs 命令 参数…
  setup                                  首次生成本机写入密钥
  status [TASK]                          查看指定任务或最近一次任务
  open                                   打开本机工作台，不需要配对
  start TASK NAME
  step TASK PERCENT PHASE MESSAGE
  image TASK ID NAME FILE [PARENT=OP ...]
  process TASK FILE                      记录一次 Process 调用，FILE 为本地 JSON
  compare TASK ID NAME A B
  finish TASK MESSAGE
  fail TASK MESSAGE
  batch FILE                             JSON 参数数组列表，文件路径相对批文件
  flush                                  重发本地队列
Process JSON 必填 id、process、inputs、output、params、status（done/error）。
可选 target、action、details、mask、durationMs、message、preview、at 和 stage。
preview 和 mask.preview 都相对单次调用 JSON。mask.method 可记生成方法，mask 为 null 表示确认无蒙版。
图片须为 JPEG 或 PNG，文件不超过 2 MiB，长边不超过 2400 像素。`;

export function localPort(s) {
  if (!/^[1-9]\d{3,4}$/.test(String(s)) || +s<1024 || +s>65535) throw Error('端口范围 1024–65535');
  return +s;
}
export function productionConfig(root=join(homedir(),'.pi-moniter'), port) {
  const dir=join(root,'local');
  if (port===undefined) {
    try { port=readFileSync(join(dir,'port.txt'),'utf8').trim(); }
    catch(e){if(e.code!=='ENOENT')throw e;port=8796;}
  }
  return {url:'http://127.0.0.1:'+localPort(port),dir,capture:join(root,'capture'),local:true};
}
function config() {
  const local = process.env.PI_MONITER_LOCAL;
  if (local === undefined) return productionConfig();
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(local)?.[1];
  if (!port || +port > 65535) throw Error('PI_MONITER_LOCAL 只接受 http://127.0.0.1:端口');
  return {
    url: 'http://127.0.0.1:' + port,
    dir: join(tmpdir(), 'pi-moniter-test-' + port),
    local:true, test:true,
  };
}
const privateFile = { flag: 'wx', mode: 0o600 };
const ensureDir = path => mkdir(path, { recursive: true, mode: 0o700 });

async function setup(conf) {
  if (conf.test) return console.log('本地测试已使用独立凭据，无需初始化。');
  await ensureDir(conf.dir);
  const file = join(conf.dir, 'writer.json');
  try {
    const body = JSON.stringify({ PI_WRITER: randomBytes(32).toString('hex') });
    await writeFile(file, body + '\n', privateFile);
    console.log('写入凭据已创建，位置为 ' + file);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    console.log('写入凭据已存在，保留原文件。');
  }
}

async function writer(conf) {
  if (conf.test) return 'test-only-local-dev';
  try {
    const value = JSON.parse(await readFile(join(conf.dir, 'writer.json'), 'utf8')).PI_WRITER;
    if (typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)) return value;
  } catch (e) {
    if (e.code === 'ENOENT') throw Error('尚无写入凭据，请先运行 node pi.mjs setup。');
  }
  // A JSON parser error may quote the credential itself.
  throw Error('无法读取写入凭据，请检查本机 writer.json 格式与权限。');
}

class Rejected extends Error {}
async function request(conf, token, path, body) {
  const headers = { Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  let res, payload;
  try {
    res = await fetch(conf.url + path, {
      method: body ? 'POST' : 'GET', headers, redirect: 'error',
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
    });
    payload = await res.json().catch(() => null);
  } catch {
    throw Error('连接失败或请求超时。');
  }
  if (!res.ok) {
    const reason = path !== '/api/pair' && typeof payload?.error === 'string'
      ? ' ' + payload.error.replaceAll(token, '[已隐藏]').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200) : '';
    const Type = res.status >= 400 && res.status < 500 ? Rejected : Error;
    throw new Type('HTTP ' + res.status + reason);
  }
  if (!payload || typeof payload !== 'object') throw Error('服务器响应格式无效。');
  return payload;
}

async function pair(conf, token, launch) {
  const { code } = await request(conf, token, '/api/pair', {});
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(code)) throw Error('配对响应无效。');
  if (!launch) return console.log(code);
  const url = conf.url + '/#join=' + encodeURIComponent(code);
  return openURL(url);
}

async function openURL(url) {
  const [exe, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  // Use a URL fragment and no command shell. Never echo the launch command or its arguments.
  try {
    await new Promise((done, reject) => {
      const child = spawn(exe, args, { stdio: 'ignore', windowsHide: true, detached: true });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); done(); });
    });
  } catch {
    throw Error('未能启动默认浏览器，请手动打开工作台。');
  }
  console.log('已请求默认浏览器打开监控页面。');
}

function expectImage(ok) {
  if (!ok) throw Error('图片格式错误或文件损坏，仅接受完整的 JPEG 或 PNG 预览。');
}
function dimensions(width, height) {
  expectImage(width > 0 && height > 0);
  if (Math.max(width, height) > 2400) throw Error(`图片尺寸 ${width} × ${height}，长边不能超过 2400 像素。`);
}

function checkPNG(buf) {
  expectImage(buf.length >= 45 && buf.toString('hex', 0, 8) === '89504e470d0a1a0a');
  const data = [];
  for (let p = 8; p + 12 <= buf.length;) {
    const length = buf.readUInt32BE(p), end = p + 8 + length;
    const type = buf.toString('latin1', p + 4, p + 8);
    expectImage(end + 4 <= buf.length && crc32(buf.subarray(p + 4, end)) === buf.readUInt32BE(end));
    if (p === 8) {
      expectImage(type === 'IHDR' && length === 13 && !buf[26] && !buf[27] && buf[28] <= 1);
      dimensions(buf.readUInt32BE(16), buf.readUInt32BE(20));
    } else if (type === 'IDAT') data.push(buf.subarray(p + 8, end));
    else if (type === 'IEND') {
      expectImage(!length && end + 4 === buf.length && data.length > 0);
      const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
      const depth = buf[24], channels = [1,0,3,1,2,0,4][buf[25]];
      expectImage(channels && [1,2,4,8,16].includes(depth) && (depth >= 8 || channels === 1));
      // Include a filter byte for each row in each nonempty Adam7 pass.
      const passes = buf[28] ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
      let bytes = 0;
      for (const [x, y, dx, dy] of passes) {
        if (x >= w || y >= h) continue;
        const row = Math.ceil(Math.ceil((w - x) / dx) * depth * channels / 8);
        bytes += (row + 1) * Math.ceil((h - y) / dy);
      }
      let pixels;
      try { pixels = inflateSync(Buffer.concat(data), { maxOutputLength: bytes }); } catch { expectImage(false); }
      expectImage(pixels.length === bytes);
      return;
    } else expectImage(type !== 'IHDR');
    p = end + 4;
  }
  expectImage(false);
}

function checkJPEG(buf) {
  expectImage(buf.length >= 12 && buf.readUInt16BE(0) === 0xffd8);
  let frame = false, scan = false;
  for (let p = 2; p < buf.length;) {
    expectImage(buf[p] === 0xff);
    while (buf[p] === 0xff) ++p;
    const marker = buf[p++];
    if (marker === 0xd9) {
      expectImage(frame && scan && p === buf.length);
      return;
    }
    expectImage(p + 2 <= buf.length && marker >= 0xc0 && !(marker >= 0xd0 && marker <= 0xd8));
    const len = buf.readUInt16BE(p);
    expectImage(len >= 2 && p + len <= buf.length);
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      expectImage(!frame && len >= 11 && len === 8 + buf[p + 7] * 3);
      dimensions(buf.readUInt16BE(p + 5), buf.readUInt16BE(p + 3));
      frame = true;
    }
    if (marker !== 0xda) { p += len; continue; }
    expectImage(frame && len >= 8 && len === 6 + buf[p + 2] * 2);
    p += len;
    const start = p;
    // Skip entropy data, including escaped FF bytes and restart markers.
    while (p < buf.length) {
      if (buf[p] !== 0xff) { ++p; continue; }
      const next = buf[p + 1];
      if (next === 0 || (next >= 0xd0 && next <= 0xd7)) p += 2;
      else break;
    }
    expectImage(p > start);
    scan = true;
  }
  expectImage(false);
}

async function imageURL(file) {
  const ext = extname(file).toLowerCase();
  expectImage(['.png', '.jpeg', '.jpg'].includes(ext));
  const fh = await open(file, 'r');
  try {
    const stat = await fh.stat();
    expectImage(stat.isFile() && stat.size > 0);
    if (stat.size > 2 * 1024 * 1024) throw Error('预览文件不能超过 2 MiB。');
    const buf = Buffer.alloc(stat.size);
    let pos = 0;
    while (pos < buf.length) {
      const { bytesRead } = await fh.read(buf, pos, buf.length - pos, pos);
      expectImage(bytesRead > 0);
      pos += bytesRead;
    }
    const png = ext === '.png';
    if (png) checkPNG(buf);
    else checkJPEG(buf);
    return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + buf.toString('base64');
  } finally { await fh.close(); }
}

function validID(s) {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(s) && !/^[a-f0-9]{64}$/i.test(s);
}

// Keep short parameter summaries and PixelMath expressions. Never forward
// the source object, executable scripts, local preview path or pasted logs.
function sensitive(value) {
  const path = /\\|:\/\/|(?:^|[\s=:,"'(])(?:[a-z]:|~|\.{1,2})?\/[\w.~\u0080-\uffff-]|\b[\w.-]+\/[\w.-]+\.[a-z]{2,5}\b|\S+@\S+\.\S+/i;
  const secret = /\b(?:authorization|bearer|pi_writer|cookie|password|passwd|api[-_ ]?key|private[-_ ]?key|access[-_ ]?token|secret|token)\b|#join=|[a-z\d_-]{48,}|(?:\b(?:key|pass|credentials?|auth)|密码|密钥|配对码)\s*[=:：]/i;
  const script = /[\x00-\x1f\x7f\u2028\u2029]|<script\b|#(?:include|define|feature-id)|\b(?:function\b|(?:var|let|const|new|import)\s+\w+|console\.|(?:executeOn|executeGlobal|eval|require|fetch|writeFile|alert|print)\s*\()|=>\s*\{/i;
  return path.test(value) || secret.test(value) || script.test(value);
}
function shortText(value, name, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || sensitive(value)) {
    throw Error(`Process 的 ${name} 需为 ${limit} 字以内的单行摘要，请移除路径、凭据和脚本。`);
  }
  return value.trim();
}

function cleanDetails(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) throw Error('details 须为实际参数组成的 JSON 对象。');
  if (JSON.stringify(details).length > 24000) throw Error('details 序列化后超过 24000 字符，请精简为必要参数。');
  const privateKey = /path|directory|folder|filename|password|passwd|secret|key$|token|credential|auth|cookie|session|invite|paircode|user(?:name)?$|mail|location|address|gps|longitude|latitude|observer|script|sourcecode|pi_writer|^__(?:proto|define)|^constructor$|密码|密钥|配对码|路径|住址|电话|邮箱|脚本|用户名/i;
  let hidden = 0;
  function clean(value, depth = 0) {
    if (depth > 32) throw Error('details 嵌套过深。');
    if (typeof value === 'string' && sensitive(value)) {
      ++hidden;
      return '[已隐藏]';
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw Error('details 中数值超出范围。');
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => clean(v, depth + 1));
    const result = Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (!k.trim() || sensitive(k) || privateKey.test(k)) { ++hidden; continue; }
      // Preserve PixelMath operators and symbols while removing source comments.
      const text = /^expression\d*$/i.test(k) && typeof v === 'string'
        ? v.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\r\n]*/g, ' ').replace(/[\r\n\t]+/g, ' ').trim()
        : v;
      result[k] = clean(text, depth + 1);
    }
    return result;
  }
  const result = clean(details);
  if (JSON.stringify(result).length > 24000) throw Error('details 序列化后超过 24000 字符，请精简为必要参数。');
  if (hidden) console.error(`details 已隐藏 ${hidden} 处疑似私密内容或脚本。`);
  return result;
}

function localPreview(file, relative) {
  if (typeof relative !== 'string' || !relative.trim() || /^(?:[a-z]+:|[\\/])/i.test(relative)) {
    throw Error('preview 须为相对于 Process JSON 的本地预览路径。');
  }
  return imageURL(resolve(dirname(file), relative));
}

async function processDetail(item, file) {
  if (!validID(item.task)) throw Error('任务 ID 无效。');
  const source = await readFile(file, 'utf8');
  let row;
  try { row = JSON.parse(source.replace(/^\uFEFF/, '')); }
  catch { throw Error('Process 详情不是有效的 JSON。'); }
  if (!validID(row?.id)) throw Error('每次 Process 调用需提供有效的独立 ID。');
  if (!Array.isArray(row.inputs) || row.inputs.length > 64 || !row.inputs.every(id => validID(id) && id !== row.id)) {
    throw Error('inputs 应为已有阶段图片或此前 Process 的 ID 数组。');
  }
  if (!row.inputs.length && !row.message) throw Error('inputs 为空时，请在 message 中注明缺少来源的原因。');
  if (row.status !== 'done' && row.status !== 'error') throw Error('Process 状态须为 done 或 error。');
  Object.assign(item, {
    id: row.id, process: shortText(row.process, 'process', 80), inputs: row.inputs,
    output: shortText(row.output, 'output', 80), params: shortText(row.params, 'params', 500), status: row.status,
  });
  if (row.source !== undefined) {
    if (!['pjsr', 'archive', 'native', 'snapshot'].includes(row.source)) throw Error('采集来源无效。');
    item.source = row.source;
  }
  if (row.historyIndex !== undefined) {
    if (!Number.isSafeInteger(row.historyIndex) || row.historyIndex < 0) throw Error('历史序号无效。');
    item.historyIndex = row.historyIndex;
  }
  if (row.target !== undefined) item.target = shortText(row.target, 'target', 80);
  if (row.action !== undefined) item.action = shortText(row.action, 'action', 80);
  if (row.code !== undefined) {
    if(!validCode(row.code))throw Error('源码格式错误或单份超过 4 Mi 字符。');
    item.code=row.code;
  }
  if (row.details !== undefined) item.details = cleanDetails(row.details);
  if (row.mask === null) item.mask = null;
  else if (row.mask !== undefined) {
    const mask = row.mask;
    item.mask = { name: shortText(mask.name, 'mask.name', 80) };
    if (mask.method !== undefined) item.mask.method = shortText(mask.method, 'mask.method', 400);
    for (const key of ['enabled', 'inverted', 'currentOnly']) {
      if (mask[key] === undefined) continue;
      if (typeof mask[key] !== 'boolean') throw Error(`mask.${key} 须为布尔值。`);
      item.mask[key] = mask[key];
    }
    if (mask.ref !== undefined) {
      if (!validID(mask.ref) || mask.ref === row.id) throw Error('mask.ref 应为已提交的图像或调用 ID。');
      item.mask.ref = mask.ref;
    }
    if (mask.preview !== undefined) item.mask.image = await localPreview(file, mask.preview);
  }
  if (row.message !== undefined) item.message = shortText(row.message, 'message', 400);
  if (row.stage !== undefined) {
    if (!validID(row.stage) || row.stage === row.id) throw Error('stage 应为已有的阶段图片 ID。');
    item.stage = row.stage;
  }
  if (row.durationMs !== undefined) {
    if (!Number.isSafeInteger(row.durationMs) || row.durationMs < 0) throw Error('durationMs 应为非负整数。');
    item.durationMs = row.durationMs;
  }
  if (row.at !== undefined) {
    if (typeof row.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(row.at) ||
        !Number.isFinite(Date.parse(row.at)) || new Date(row.at.slice(0, 10)).toISOString().slice(0, 10) !== row.at.slice(0, 10)) {
      throw Error('at 应为含时区的 ISO 8601 日期时间。');
    }
    item.at = row.at;
  }
  if (row.preview !== undefined) item.image = await localPreview(file, row.preview);
  return item;
}

async function event(argv, cwd) {
  if (!Array.isArray(argv) || !argv.every(x => (typeof x === 'string' && x.trim()) || Number.isFinite(x))) {
    throw Error('事件参数须为非空字符串或数字。');
  }
  const [kind, task, ...args] = argv.map(String);
  const arity = { start: 1, step: 3, image: 3, process: 1, compare: 4, finish: 1, fail: 1 };
  if (!task || !Object.hasOwn(arity, kind) || (kind === 'image' ? args.length < 3 : args.length !== arity[kind])) {
    throw Error('事件命令或参数个数不正确。\n' + usage);
  }
  const item = { kind, task, uid: randomUUID(), at: new Date().toISOString() };
  if (kind === 'process') return processDetail(item, resolve(cwd, args[0]));
  if (kind === 'start') item.name = args[0];
  else if (kind === 'step') {
    const [value, phase, message] = args, percent = Number(value);
    if (!/^\d+(?:\.\d+)?$/.test(value) || percent > 100) throw Error('进度须为 0 到 100 的数字。');
    Object.assign(item, { percent, phase, message });
  } else if (kind === 'image') {
    const [id, name, file, ...links] = args;
    const parents = links.map(link => {
      const i = link.indexOf('=');
      if (i <= 0 || !link.slice(0, i).trim() || !link.slice(i + 1).trim()) throw Error('父图参数格式应为 PARENT=OP。');
      return { id: link.slice(0, i).trim(), op: link.slice(i + 1).trim() };
    });
    Object.assign(item, { id, name, parents, image: await imageURL(resolve(cwd, file)) });
    if(isFinal(item))Object.defineProperty(item,'previewFile',{value:resolve(cwd,file)});
  } else if (kind === 'compare') {
    const [id, name, a, b] = args;
    Object.assign(item, { id, name, a, b });
  } else item.message = args[0];
  return item;
}

async function events(argv) {
  if (argv[0] === 'flush') return [];
  if (argv[0] !== 'batch') return [await event(argv, process.cwd())];
  const file = resolve(argv[1]);
  const source = await readFile(file, 'utf8');
  let rows;
  try { rows = JSON.parse(source.replace(/^\uFEFF/, '')); }
  catch { throw Error('批文件不是有效的 JSON。'); }
  if (!Array.isArray(rows) || !rows.length) throw Error('批文件须为非空 JSON 数组，每项为一条事件的参数数组。');
  const items = [];
  for (const [i, row] of rows.entries()) {
    try { items.push(await event(row, dirname(file))); }
    catch (e) { throw Error('批文件第 ' + (i + 1) + ' 条指令出错，' + e.message); }
  }
  return items;
}

// Serialize queue writers and senders. A terminated CLI leaves only its PID,
// so the next invocation can recover the lock and replay unchanged event IDs.
async function lockQueue(dir) {
  const lock = join(dir, 'queue.lock'), start = Date.now();
  for (;;) {
    try {
      await writeFile(lock, String(process.pid), privateFile);
      return () => unlink(lock);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try {
      const pid = Number(await readFile(lock, 'utf8'));
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); }
        catch (e) { if (e.code === 'ESRCH') { await unlink(lock); continue; } }
      }
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    if (Date.now() - start > 60000) throw Error('等待写入队列超时，本次事件尚未入队。');
    await delay(100);
  }
}

async function send(conf, token, items) {
  if(!conf.local&&items.some(e=>e.code))throw Error('完整源码只允许保存在本机。');
  const queue = join(conf.dir, 'queue'), rejected = join(conf.dir, 'rejected');
  await ensureDir(queue);
  const unlock = await lockQueue(conf.dir);
  try {
    const pending = (await readdir(queue)).filter(s => /^\d{16}-[0-9a-f-]{36}\.json$/.test(s)).sort();
    let seq = pending.length ? Number(pending.at(-1).slice(0, 16)) : 0;
    for (const item of items) {
      const file = String(++seq).padStart(16, '0') + '-' + item.uid + '.json';
      const path = join(queue, file);
      const queued=conf.local&&item.previewFile?{...item,previewFile:item.previewFile}:item;
      await writeFile(path + '.tmp', JSON.stringify(queued), privateFile);
      await rename(path + '.tmp', path);
      pending.push(file);
    }
    let bad = 0, result;
    for (const [index, file] of pending.entries()) {
      const path = join(queue, file);
      let item;
      try {
        try { item = JSON.parse(await readFile(path, 'utf8')); }
        catch (e) { if (e instanceof SyntaxError) throw new Rejected('队列记录损坏'); throw e; }
        if(!conf.local&&item.code)throw new Rejected('完整源码只允许保存在本机。');
        const previewFile=item.previewFile;
        delete item.previewFile;
        result = await request(conf, token, '/api/event', item);
        if (result.ok !== true) throw Error('服务器未确认写入。');
        if(conf.local&&previewFile)await registerFinal(conf,item,previewFile).catch(()=>console.error('无法关联原始 XISF，预览已保留。'));
        await unlink(path);
      } catch (e) {
        if (!(e instanceof Rejected)) {
          throw Error(`${e.message} 仍有 ${pending.length - index} 条事件保存在队列中，请稍后运行 node pi.mjs flush。`);
        }
        await ensureDir(rejected);
        await rename(path, join(rejected, file));
        ++bad;
        console.error(`第 ${index + 1} 条事件被拒绝（${item?.kind || '未知'}），${e.message}。记录已移至 ${join(rejected, file)}`);
      }
    }
    if (bad) throw Error(`${bad} 条事件未通过校验，其余事件已发送。请修正后重新提交被拒绝的事件。`);
    console.log(JSON.stringify(result || { ok: true, pending: 0 }));
  } finally { await unlock(); }
}

async function main(argv, conf=config()) {
  const cmd = argv[0];
  if (!cmd || ['help', '--help', '-h'].includes(cmd)) return console.log(usage);
  if (['setup', 'pair', 'open', 'flush'].includes(cmd) && argv.length !== 1 ||
      cmd === 'status' && argv.length > 2 ||
      cmd === 'batch' && argv.length !== 2) throw Error(usage);
  if (conf.local && cmd==='pair') throw Error('本机免配对。云端配对仅由独立的 cloud.mjs 处理。');
  if (conf.local && cmd==='open') {
    const {openLocal}=await import('./local.mjs');
    return openLocal(conf);
  }
  if (cmd === 'setup') return setup(conf);
  if (cmd === 'status') {
    if (argv.length > 1 && !validID(argv[1])) throw Error('任务 ID 无效。');
    const path = '/api/state' + (argv.length > 1 ? '?job=' + encodeURIComponent(argv[1]) : '');
    return console.log(JSON.stringify(await request(conf, await writer(conf), path)));
  }
  if (cmd === 'pair' || cmd === 'open') return pair(conf, await writer(conf), cmd === 'open');
  const items = await events(argv);
  await send(conf, await writer(conf), items);
}

export { main, setup, openURL, config, writer, request, Rejected, validID, shortText, cleanDetails, imageURL };
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2)).catch(e => {
  console.error(e.message);
  process.exitCode = 1;
});
