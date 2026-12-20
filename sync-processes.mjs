#!/usr/bin/env node
// Consume only PIProcessLog's atomic, one-call-per-file exports. No watcher
// runs unless explicitly requested. The existing CLI owns all authentication.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, open, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { config, writer, request, shortText } from './pi.mjs';

const cli = fileURLToPath(new URL('./pi.mjs', import.meta.url));
const usage = `用法  node sync-processes.mjs TASK DIR [--watch] [--retry-failed]
      node sync-processes.mjs TASK DIR --check
DIR 为单个任务的本机私有绝对目录，只接收 p000001.json 至 p999999.json。
默认顺序补发一次。--watch 持续同步，仅在有 PJSR 活动信号时上报采集状态，Ctrl+C 停止。
--retry-failed 在启动时重新检查并尝试之前失败的记录一次。
--check 只在本机检查命名、依赖字段和预览文件，不联网、不写入。`;
const idPattern = /^p(?!000000)\d{6}$/;
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) && !/^[a-f0-9]{64}$/i.test(id);
const privateWrite = { flag: 'wx', mode: 0o600 };

function environment() {
  const test = process.env.PI_MONITER_LOCAL;
  if (test === undefined) return { site: 'local', store: config().dir };
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(test)?.[1];
  if (!port || +port > 65535) throw Error('无效的本地测试地址。');
  return { site: 'test-' + port, store: join(tmpdir(), 'pi-moniter-test-' + port) };
}

async function privateDirectory(path) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw Error('请指定本地绝对目录。');
  const dir = resolve(path);
  const canonical = await realpath(dir);
  const same = process.platform === 'win32' ? canonical.toLowerCase() === dir.toLowerCase() : canonical === dir;
  if (!same || !(await lstat(dir)).isDirectory() || dir === parse(dir).root) {
    throw Error('请使用独立的任务目录，不可使用根目录、目录联接或符号链接。');
  }
  return dir;
}

async function regular(path, max) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > max) throw Error('需要大小合规的独立常规文件。');
}

async function inspect(dir, id) {
  const file = join(dir, id + '.json');
  await regular(file, 40 * 1024 * 1024);
  let row;
  try { row = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { throw Error('本地调用 JSON 无效。'); }
  if (row?.id !== id || !['done', 'error'].includes(row.status) ||
      ![row.process, row.output, row.params].every(x => typeof x === 'string' && x.trim()) ||
      !Array.isArray(row.inputs) || row.inputs.length > 64 || !row.inputs.every(x => validId(x) && x !== id) ||
      (!row.inputs.length && !row.message) || (row.stage !== undefined && !validId(row.stage)) ||
      (row.mask?.ref !== undefined && (!validId(row.mask.ref) || row.mask.ref === id))) {
    throw Error('文件名、调用字段或输入 ID 不正确。');
  }
  for (const [name, expected] of [[row.preview, id + '.jpg'], [row.mask?.preview, id + '-mask.jpg']]) {
    if (name === undefined) continue;
    if (name !== expected) throw Error('预览名称与调用不符。');
    await regular(join(dir, name), 2097152);
  }
  return file;
}

const activityName = /^\.pi-activity-(p(?!000000)\d{6})-(\d{6})\.json$/;
async function readActivity(dir) {
  await privateDirectory(dir);
  const file = (await readdir(dir)).filter(f => activityName.test(f)).sort().at(-1);
  if (!file) return;
  const [, id, sequence] = activityName.exec(file);
  const path = join(dir, file);
  await regular(path, 2048);
  const row = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  if (row?.source !== 'pjsr' || row.id !== id || typeof row.at !== 'string' ||
      !Number.isSafeInteger(row.instance) || row.instance < 0 || row.instance > 65535 ||
      !Number.isFinite(Date.parse(row.at)) || new Date(row.at).toISOString() !== row.at ||
      (sequence === '999999' ? !['done','error'].includes(row.state) : row.state !== 'running')) return;
  // Use the same public-field checks as process publication. Never forward the
  // raw marker, parameters, paths, or user-supplied messages as a heartbeat.
  function name(value) {
    if (value === undefined) return;
    if (!/^[a-z_]\w*(?:->[a-z_]\w*)?$/i.test(shortText(value, '活动名称', 80))) throw Error();
    return value;
  }
  return { id, at:row.at, state:row.state, instance:row.instance, view:name(row.view), process:name(row.process) };
}

// Only an actual PI event renews the timestamp. A blocked script, stale file,
// empty directory or busy uploader cannot indefinitely keep PI marked online.
function watchActivity(task, dir) {
  let lastKey, due = 0, active, pending, closed = false, warned = false;
  async function post(row, state) {
    const conf = config();
    const status = {running:'执行中', done:'已结束', error:'执行失败'}[row.state];
    const activity = [row.process, state === 'disconnected' ? '活动信号超时' :
      state === 'paused' && row.state === 'running' ? '同步已停止' : status].filter(Boolean).join(' · ');
    const body = {uid:randomUUID(), at:row.at, task, kind:'bridge', state, source:'pjsr',
      instance:row.instance, view:row.view, activity};
    try {
      // Best effort only. Do not put heartbeats in the CLI's durable queue.
      if (!(await request(conf, await writer(conf), '/api/event', body))?.ok) throw Error();
      warned = false;
      return true;
    } catch {
      if (!warned) console.error('PJSR 采集状态未同步，已跳过心跳，逐次调用仍按原队列处理。');
      warned = true;
      return false;
    }
  }
  async function tick() {
    const row = await readActivity(dir).catch(() => null);
    if (closed) return;
    const now = Date.now(), age = now - Date.parse(row?.at);
    if (!row || age > 60000 || age < -5000) {
      if (active && now - Date.parse(active.at) > 60000) {
        await post(active, 'disconnected');
        active = null;
      }
      return;
    }
    const state = row.state === 'running' ? 'connected' : 'paused';
    const key = row.id + ':' + row.state + ':' + row.instance;
    if (key === lastKey && now < due) return;
    lastKey = key;
    due = now + 15000;
    if (await post(row, state)) {
      active = state === 'connected' ? row : null;
      if (!active) due = Infinity;
    }
  }
  function poll() {
    if (!closed && !pending) pending = tick().finally(() => { pending = null; });
  }
  const interval = setInterval(poll, 1000);
  poll();
  return async () => {
    clearInterval(interval);
    closed = true;
    await pending;
    if (active) await post(active, 'paused');
  };
}

// No shell, no user-provided command names. Never echo subprocess output,
// which can include private job details and local paths.
function invoke(...args) {
  return new Promise(done => {
    execFile(process.execPath, [cli, ...args], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        let data;
        try { data = JSON.parse(stdout); } catch {}
        const http = Number(/HTTP (\d{3})/.exec(stderr)?.[1]);
        const offline = http >= 500 || stderr.includes('连接失败或请求超时');
        done({ ok: !error && !!data, data, http, offline });
      });
  });
}

// Read only CLI event headers, never writer.json or the image payload.
async function queueIds(store, task) {
  const folder = join(store, 'queue'), ids = new Set();
  let files;
  try { files = await readdir(folder); }
  catch (e) { if (e.code === 'ENOENT') return ids; throw e; }
  for (const name of files) {
    if (!/^\d{16}-[0-9a-f-]{36}\.json$/.test(name)) continue;
    const path = join(folder, name);
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1) continue;
      const fh = await open(path, 'r');
      try {
        const buf = Buffer.alloc(512);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        const header = buf.toString('utf8', 0, bytesRead);
        if (!/"kind"\s*:\s*"process"/.test(header) || /"task"\s*:\s*"([\w-]+)"/.exec(header)?.[1] !== task) continue;
        const id = /"id"\s*:\s*"(p\d{6})"/.exec(header)?.[1];
        if (id) ids.add(id);
      } finally { await fh.close(); }
    } catch (e) { if (e.code !== 'ENOENT') throw e; } // A different CLI invocation just drained this file.
  }
  return ids;
}

async function acquire(path) {
  try { await writeFile(path, String(process.pid), privateWrite); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    await regular(path, 24);
    const pid = Number(await readFile(path, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw Error('检查点锁无效，请先核实原同步器是否仍在运行。');
    try { process.kill(pid, 0); throw Error('该目录已有同步器在运行。'); }
    catch (err) { if (err.code !== 'ESRCH') throw err; }
    await unlink(path);
    await writeFile(path, String(process.pid), privateWrite);
  }
}

async function readState(path, task) {
  try {
    await regular(path, 1024 * 1024);
    const state = JSON.parse(await readFile(path, 'utf8'));
    if (state.task !== task || !state.rows || Object.entries(state.rows).some(([k,v]) =>
      !idPattern.test(k) || !['sending','confirmed','queued','failed'].includes(v))) throw Error();
    return state;
  } catch (e) {
    if (e.code === 'ENOENT') return { task, rows: {} };
    throw Error('检查点损坏或属于另一任务，请使用匹配的私有目录。');
  }
}

async function sync(task, dir, { watch, check, retry }) {
  const { store, site } = environment();
  const path = join(dir, '.pi-sync-' + site + '.json');
  const state = check ? { rows: {} } : await readState(path, task);
  const { rows } = state;
  const stopActivity = watch && !check ? watchActivity(task, dir) : null;
  let stop = false, first = true, nextProbe = 0;
  const onStop = () => { stop = true; };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);
  async function mark(id, status) {
    if (rows[id] === status) return;
    rows[id] = status;
    const temp = path + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify(state), privateWrite);
    await rename(temp, path);
    if (status !== 'sending') console.log(id + ' ' + ({confirmed:'已确认',queued:'已入队',failed:'同步失败，保留待检查'})[status]);
  }
  async function snapshot() {
    const result = await invoke('status', task);
    const job = result.data?.job;
    if (result.ok && job?.id === task) return new Set((job.processes || []).map(p => p.id));
    if (result.offline) return null;
    if (result.http === 404) throw Error('请先用 pi.mjs start 建立目标任务。');
    throw Error('无法确认目标任务，请检查 CLI 的 status 结果及写入配置。');
  }
  try {
    if (watch) console.log('正在监听任务 ' + task + ' 的 Process 记录，按 Ctrl+C 停止。');
    do {
      await privateDirectory(dir);
      const ids = (await readdir(dir)).filter(f => /^p(?!000000)\d{6}\.json$/.test(f)).sort().map(f => f.slice(0, 7));
      const fresh = ids.filter(id => !rows[id] || (first && retry && rows[id] === 'failed'));
      const pending = ids.filter(id => ['queued','sending'].includes(rows[id]));
      if (check) {
        for (const id of ids) {
          try { await inspect(dir, id); }
          catch { throw Error(id + ' 的调用记录、依赖或配套预览不合规。'); }
        }
        console.log('离线检查通过，共 ' + ids.length + ' 条调用。');
        return;
      }
      if (fresh.length || (pending.length && Date.now() >= nextProbe)) {
        let queued = await queueIds(store, task);
        let confirmed = await snapshot();
        for (const id of fresh) {
          if (queued.has(id)) await mark(id, 'queued');
          else if (confirmed?.has(id)) await mark(id, 'confirmed');
        }
        // The ordinary CLI also drains its queue on each new publication.
        // When a watch goes idle, retry the original UIDs only after recovery.
        if (confirmed && !stop && ids.some(id => queued.has(id))) {
          await invoke('flush');
          queued = await queueIds(store, task);
          confirmed = await snapshot();
        }
        for (const id of [...new Set([...pending, ...fresh])].sort()) {
          if (stop) break;
          if (rows[id] === 'confirmed') continue;
          if (confirmed?.has(id)) { await mark(id, 'confirmed'); continue; }
          if (queued.has(id)) { await mark(id, 'queued'); continue; }
          if (rows[id] === 'queued' || rows[id] === 'sending') {
            // Uncertain after a crash. Do not issue a second UID automatically.
            if (confirmed) await mark(id, 'failed');
            continue;
          }
          let file;
          try { file = await inspect(dir, id); }
          catch {
            console.error(id + ' 的 JSON 或预览不匹配，请在本机核查。');
            await mark(id, 'failed');
            continue;
          }
          await mark(id, 'sending');
          const result = await invoke('process', task, file);
          if (result.ok && result.data.ok === true) await mark(id, 'confirmed');
          else if ((await queueIds(store, task)).has(id)) await mark(id, 'queued');
          else {
            const accepted = await snapshot();
            if (accepted?.has(id)) await mark(id, 'confirmed');
            else if (accepted) {
              console.error(id + (result.http ? ' HTTP ' + result.http : ' 未通过检查，请核对本机调用记录。'));
              await mark(id, 'failed');
            }
          }
        }
        nextProbe = Date.now() + 15000;
      }
      first = false;
      if (watch && !stop) await delay(800);
    } while (watch && !stop);
    const counts = Object.values(rows);
    const failed = counts.filter(v => v === 'failed').length;
    const pending = counts.filter(v => v === 'queued' || v === 'sending').length;
    console.log(`已确认 ${counts.length - failed - pending} 条，待确认 ${pending} 条，待检查 ${failed} 条。`);
    if (failed || pending) process.exitCode = 1;
  } finally {
    process.off('SIGINT', onStop);
    process.off('SIGTERM', onStop);
    await stopActivity?.();
  }
}

async function main([task, path, ...flags]) {
  if (!task || ['--help','-h'].includes(task)) return console.log(usage);
  if (!validId(task) || !path || flags.some(f => !['--watch','--check','--retry-failed'].includes(f)) ||
      (flags.includes('--check') && flags.length !== 1)) throw Error(usage);
  const dir = await privateDirectory(path);
  const options = { watch: flags.includes('--watch'), retry: flags.includes('--retry-failed'), check: flags.includes('--check') };
  if (options.check) return sync(task, dir, options);
  const lock = join(dir, '.pi-sync.lock');
  await acquire(lock);
  try { await sync(task, dir, options); }
  finally { await unlink(lock); }
}

main(process.argv.slice(2)).catch(e => {
  console.error(e.code ? '无法安全读取目录或保存同步状态（' + e.code + '）。' : e.message);
  process.exitCode = 1;
});
