// All captures are in memory. Never open PI, read user files or send events.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';
import timers from 'node:timers/promises';
import { heartbeat, page, run } from '../live.mjs';
import { emptyTimeline, plan } from '../timeline.mjs';

const session = 'pi-2-1234-1797770000000', task = 'preview';
const conf = { dir: resolve('virtual-test-root') }, dir = join(conf.dir, 'capture', session);
const beat = { source: 'native', instance: 2, state: 'connected' };
const pulse = { ...beat, version: 1, pid: 1234, missed: 0, count: 2 };
const capturedAt = '2026-12-20T01:00:00.000Z';
const key = n => n.toString(16).padStart(8, '0');
const step = (index, extra) => ({ index, process: 'PixelMath', fingerprint: key(index), ...extra });
const row = (seq, from, steps, extra) => {
  const end = from + steps.length;
  return {
    ok: true, version: 1, seq, track: 1, viewId: 'Nebula', capturedAt, from,
    baseline: false, reason: seq === 1 ? 'created' : 'updated',
    historyIndex: end, nextFrom: end, hasMore: false,
    historyKeys: Array.from({ length: end }, (_, i) => key(i+1)), steps, ...extra,
  };
};
const base = row(1, 2, [], { from: -1, reason: 'bound', baseline: true });
const update = row(2, 2, [step(3)]);
const currentMask = {
  name: 'Mask', enabled: true, inverted: false, lineage: ['RangeSelection', 'Convolution'],
  index: 1, last: key(1),
};
const apply = (record, state = emptyTimeline()) => plan(state, record, session, task, beat);
const processes = batch => batch.events.filter(e => e.kind === 'process');

test('binding records the history baseline without claiming earlier calls or outputs', () => {
  const initial = emptyTimeline(), first = apply(base, initial);
  assert.deepEqual(initial, { seq: 0, tracks: {}, calls: 0 });
  assert.deepEqual(first.state.tracks[1].steps, { 1: { key: key(1) }, 2: { key: key(2) } });
  assert.equal(first.state.tracks[1].cursor, 2);
  assert.equal(first.state.calls, 0);
  assert.equal(first.tail, undefined);
  assert.deepEqual(first.events.map(e => e.kind), ['bridge']);

  const saved = structuredClone(first.state);
  const at = '2026-12-20T00:59:59.000Z';
  const record = row(2, 2, [step(3, {
    at, durationMs: 75, details: { expression: '$T*0.9 /* omitted */', filePath: 'private.xisf' },
  }), step(4)]);
  const result = apply(record, first.state);
  assert.deepEqual(first.state, saved);
  assert.deepEqual(result, apply(record, first.state));
  const [a, b] = processes(result);
  assert.equal(a.details.expression, '$T*0.9');
  assert.doesNotMatch(JSON.stringify(result.events), /private\.xisf|omitted/);
  assert.deepEqual(a.inputs, []);
  assert.equal(a.at, at);
  assert.equal(a.durationMs, 75);
  assert.equal(b.at, capturedAt);
  assert.deepEqual(b.inputs, [a.id]);
  assert.equal(result.tail, b);
  assert.equal(result.state.calls, 2);
  assert.equal(new Set(result.events.map(e => e.uid)).size, result.events.length);
  const other = plan(first.state, record, 'pi-3-5678-1797770000000', task, { ...beat, instance: 3 });
  assert.notEqual(b.uid, other.tail.uid);
});

test('created views, partial pages, renaming, mask changes and closure stay on their track', () => {
  const first = apply(row(1, 0, [step(1)], {
    createdBy: 'ImageIntegration', hasMore: true, historyIndex: 2, historyKeys: [key(1), key(2)],
    currentMask,
  }));
  assert.equal(first.tail, undefined);
  const [a] = processes(first);
  assert.match(a.message, /ImageIntegration/);
  assert.equal(a.mask, undefined);
  const renamed = apply(row(2, 1, [step(2)], { viewId: 'After' }), first.state);
  assert.deepEqual(renamed.tail.inputs, [a.id]);
  assert.equal(renamed.tail.output, 'After');
  assert.match(renamed.events[0].message, /Nebula.*After/);
  const change = apply(row(3, 2, [], { reason: 'mask', currentMask: null, viewId: 'After' }), renamed.state);
  assert.equal(change.tail, undefined);
  assert.match(change.events[0].message, /解除蒙版/);
  const closed = apply(row(4, 2, [], { closed: true, viewId: 'After' }), change.state);
  assert.ok(closed.state.tracks[1].closed);
  assert.deepEqual(processes(closed), []);
  assert.throws(() => apply(row(5, 2, [step(3)]), closed.state));
  const fresh = apply(row(5, 0, [step(1)], { track: 2, viewId: 'After', reason: 'created' }), closed.state);
  assert.deepEqual(fresh.tail.inputs, []);
});

test('enabled container items run depth-first and only the outer container owns the output', () => {
  const children = [
    { process: 'CurvesTransformation' },
    { process: 'SCNR', enabled: false },
    { process: 'ProcessContainer', children: [{ process: 'Convolution' }] },
  ];
  const result = apply(row(1, 0, [step(1), step(2, { process: 'ProcessContainer', children })], { currentMask }));
  const chain = processes(result);
  assert.deepEqual(chain.map(e => e.process), [
    'PixelMath', 'CurvesTransformation', 'Convolution', 'ProcessContainer', 'ProcessContainer',
  ]);
  assert.ok(result.events.some(e => e.kind === 'bridge' && e.message.includes('SCNR')));
  assert.equal(result.state.calls, chain.length);
  for (const [i, e] of chain.entries()) {
    assert.deepEqual(e.inputs, i ? [chain[i-1].id] : []);
    if (e !== result.tail) assert.equal(e.mask, undefined);
  }
  assert.equal(result.tail, chain.at(-1));
  assert.equal(result.tail.mask.currentOnly, true);
  assert.equal(result.state.tracks[1].steps[2].id, result.tail.id);
});

test('undo and redo reuse IDs, while a changed step invalidates even a matching suffix', () => {
  const original = apply(row(1, 0, [step(1), step(2), step(3)]));
  const undo = apply(row(2, 1, [], { from: 3, truncated: true }), original.state);
  assert.equal(undo.state.tracks[1].cursor, 1);
  assert.equal(undo.tail, undefined);
  const redo = apply(row(3, 1, [step(2), step(3)]), undo.state);
  assert.deepEqual(processes(redo), []);
  assert.equal(redo.tail, undefined);
  assert.deepEqual(redo.state.tracks, original.state.tracks);
  const changed = step(2, { fingerprint: 'abcdef01', process: 'SCNR' });
  const historyKeys = [key(1), changed.fingerprint, key(3)];
  for (const [prior, record] of [
    [undo, row(3, 1, [changed, step(3)], { historyKeys })],
    [redo, row(4, 0, [step(1), changed, step(3)], { historyKeys, replaced: true })],
  ]) {
    const fork = apply(record, prior.state);
    const [a, b, extra] = processes(fork);
    assert.equal(extra, undefined);
    assert.deepEqual(a.inputs, [processes(original)[0].id]);
    assert.deepEqual(b.inputs, [a.id]);
    assert.notEqual(b.id, original.tail.id);
    assert.equal(fork.state.calls, 5);
    assert.equal(fork.tail, b);
  }
});

test('current mask references require a unique live view with the right cursor and key', () => {
  const initial = apply(row(1, 0, [step(1)], { viewId: 'Mask', track: 2 }));
  const target = row(2, 0, [step(1)], { reason: 'created', currentMask });
  const mask = apply(target, initial.state).tail.mask;
  assert.equal(mask.ref, initial.tail.id);
  assert.match(mask.method, /RangeSelection.*Convolution/);
  for (const override of [{ index: 0 }, { last: key(2) }, { name: 'Other' }]) {
    const other = apply({ ...target, currentMask: { ...currentMask, ...override } }, initial.state);
    assert.equal(other.tail.mask.ref, undefined);
  }
  const closed = apply(row(2, 1, [], { viewId: 'Mask', track: 2, closed: true }), initial.state);
  const duplicate = apply(row(2, 0, [step(1)], { viewId: 'Mask', track: 3, reason: 'created' }), initial.state);
  for (const prior of [closed, duplicate]) {
    assert.equal(apply({ ...target, seq: 3 }, prior.state).tail.mask.ref, undefined);
  }
});

test('invalid sequence, fingerprints, unsafe names and oversized containers leave state intact', () => {
  const { state } = apply(base), before = structuredClone(state);
  for (const bad of [
    { version: 2 }, { seq: 3 }, { track: 0 }, { viewId: '../Outside' }, { capturedAt: 'yesterday' },
    { baseline: true }, { hasMore: true }, { from: 1 }, { replaced: true },
    { historyKeys: [] }, { historyKeys: [key(1), key(2), 'ABCDEF01'] },
    { historyKeys: [key(4), key(2), key(3)] }, { steps: [] },
    { historyKeys: [key(1), key(2), key(4)] }, { steps: [step(3, { process: '/local' })] },
    { currentMask: { name: '../Mask' } }, { currentMask: { ...currentMask, lineage: ['../Mask'] } },
    { steps: [step(3, { children: [{ process: 'SCNR' }] })] },
    { steps: [step(3, { process: 'ProcessContainer', children: Array(25).fill({ process: 'SCNR' }) })] },
  ]) assert.throws(() => apply({ ...update, ...bad }, state), JSON.stringify(bad));
  const repeated = row(2, 2, [step(3), step(3)]);
  assert.throws(() => apply(repeated, state));
  assert.deepEqual(state, before);
});

// Grayscale JPEG fixtures with a single zero-coefficient block. Distinct widths
// make accidental swapping of the image and mask immediately observable.
function jpeg(width) {
  const codes = '01' + '00'.repeat(16);
  return Buffer.from('ffd8ffdb004300' + '01'.repeat(64) +
    'ffc0000b080001' + width.toString(16).padStart(4, '0') + '01011100' +
    'ffc4002600' + codes + '10' + codes + 'ffda0008010100003f003fffd9', 'hex');
}
const url = bytes => 'data:image/jpeg;base64,' + bytes.toString('base64');
const filename = i => 'e' + String(i).padStart(8, '0');

// These tests run sequentially. Keep the built-in named exports used by the
// bridge in sync with the test doubles, including when an assertion fails.
function capture(t) {
  const files = new Map(), reads = [], forbidden = [], retries = [];
  let canonical = dir;
  function put(name, value, metadata) {
    const bytes = Buffer.isBuffer(value) ? value :
      Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    files.set(join(dir, name), { bytes, stat: {
      size: bytes.length, nlink: 1, mtimeMs: Date.now(), isFile: () => true, ...metadata,
    } });
  }
  function lookup(path) {
    reads.push(path);
    assert.ok(files.has(path), 'Unexpected file ' + path);
    return files.get(path);
  }
  function block(action) {
    return () => { forbidden.push(action); assert.fail('Unexpected ' + action); };
  }
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.deepEqual(forbidden, []);
  });
  t.mock.method(globalThis, 'fetch', block('network'));
  for (const op of ['writeFile', 'rename', 'unlink', 'readdir']) t.mock.method(fs, op, block(op));
  t.mock.method(timers, 'setTimeout', async ms => { retries.push(ms); });
  t.mock.method(fs, 'realpath', async path => { assert.equal(path, dir); return canonical; });
  t.mock.method(fs, 'lstat', async path => path === dir ? { isDirectory: () => true } : lookup(path).stat);
  t.mock.method(fs, 'readFile', async (path, encoding) => lookup(path).bytes.toString(encoding));
  t.mock.method(fs, 'open', async (path, flags) => {
    assert.equal(flags, 'r');
    const { bytes, stat } = lookup(path);
    return {
      stat: async () => stat,
      read: async (buf, pos, length, offset) => ({
        bytesRead: bytes.copy(buf, pos, offset, offset + Math.min(length, 50)),
      }),
      close: async () => {},
    };
  });
  syncBuiltinESMExports();
  return {
    put, reads, retries, redirect: path => { canonical = path; },
    record: (r, metadata) => put(filename(r.seq) + '.json', r, metadata),
    next: (state = emptyTimeline()) => page(dir, state, session, task, beat),
  };
}

test('page attaches current previews only to the actual output, never to a binding or intermediate step', async t => {
  const { put, record, next, reads } = capture(t);
  const flags = { currentMask, preview: true, maskPreview: true };
  record({ ...base, ...flags });
  const first = await next();
  assert.equal(first.tail, undefined);
  assert.ok(reads.every(path => path.endsWith('.json')));
  record(row(2, 2, [step(3), step(4)], flags));
  put('e00000002.jpg', jpeg(2));
  put('e00000002-mask.jpg', jpeg(1));
  const second = await next(first.state);
  const [prior, output] = processes(second);
  assert.equal(prior.image, undefined);
  assert.equal(prior.mask, undefined);
  assert.equal(output.image, url(jpeg(2)));
  assert.equal(output.mask.image, url(jpeg(1)));
  assert.equal(output.mask.currentOnly, true);
  assert.ok(!JSON.stringify(second.state).includes('base64'));
});

test('known historical mask or explicitly absent mask takes priority over a current preview', async t => {
  const { record, next, reads } = capture(t);
  for (const mask of [{ name: 'Historical', enabled: false, inverted: true }, null]) {
    record(row(1, 0, [step(1, { mask })], { currentMask, maskPreview: true }));
    assert.deepEqual((await next()).tail.mask, mask);
  }
  assert.ok(reads.every(path => path.endsWith('.json')));
});

test('page rejects links, invalid JPEGs and files beyond byte or dimension limits', async t => {
  const { put, record, next } = capture(t);
  const input = row(1, 0, [step(1)], { preview: true });
  for (const metadata of [{ isFile: () => false }, { nlink: 2 }, { size: 40*1024*1024 + 1 }]) {
    record(input, metadata);
    await assert.rejects(next(), /格式或顺序/);
  }
  record(input);
  for (const [data, metadata] of [
    [jpeg(1), { nlink: 2 }], [jpeg(1), { isFile: () => false }], [jpeg(1), { size: 2*1024*1024 + 1 }],
    [jpeg(2401)], [jpeg(1).subarray(0, -2)], [Buffer.from('invalid JPEG')],
  ]) {
    put('e00000001.jpg', data, metadata);
    await assert.rejects(next(), /格式|长边/);
  }
});

test('heartbeat distinguishes a fresh native pulse, stale data, explicit stop and manual snapshot', async t => {
  const { put, retries } = capture(t);
  const now = Date.now();
  for (const [fields, mtimeMs, source, state, stopped] of [
    [{ source: undefined }, now, 'native', 'connected', false],
    [{}, now - 61000, 'native', 'disconnected', false],
    [{}, now + 10000, 'native', 'disconnected', false],
    [{ state: 'disconnected' }, now, 'native', 'disconnected', true],
    [{ source: 'snapshot' }, now, 'snapshot', 'paused', false],
    [{ source: 'snapshot', stopped: true }, now, 'snapshot', 'paused', true],
  ]) {
    put('heartbeat.json', { ...pulse, ...fields }, { mtimeMs });
    assert.deepEqual(await heartbeat(dir, session), {
      source, state, stopped, instance: 2, count: 2, missed: 0, mtime: mtimeMs,
    });
  }
  assert.deepEqual(retries, []);
});

test('heartbeat retries a partial write, rejects foreign sessions, malformed and oversize records', async t => {
  const { put, retries } = capture(t);
  put('heartbeat.json', '\uFEFF' + JSON.stringify(pulse));
  fs.readFile.mock.mockImplementationOnce(async () => '{"version":');
  assert.equal((await heartbeat(dir, session)).state, 'connected');
  assert.deepEqual(retries, [80]);
  for (const fields of [{ instance: 3 }, { pid: 7 }, { count: 1e8 }, { missed: -1 }, { source: 'unknown' }]) {
    put('heartbeat.json', { ...pulse, ...fields });
    await assert.rejects(heartbeat(dir, session), /格式或顺序/);
  }
  put('heartbeat.json', pulse, { size: 4097 });
  await assert.rejects(heartbeat(dir, session), /格式或顺序/);
});

test('--check replays only the selected capture, without reading a checkpoint or using credentials', async t => {
  const { put, record, reads, redirect } = capture(t);
  put('heartbeat.json', pulse);
  record(base);
  record(update);
  const result = await run(conf, '--check', session);
  assert.equal(result.seq, 2);
  assert.equal(result.calls, 1);
  assert.deepEqual(new Set(reads), new Set(['heartbeat.json', 'e00000001.json', 'e00000002.json'].map(s => join(dir,s))));
  const count = reads.length;
  await assert.rejects(run(conf, '--check', '../' + session), /格式或顺序/);
  await assert.rejects(run(conf, '--check', session, '../task'), /格式或顺序/);
  redirect(resolve('other-folder'));
  await assert.rejects(run(conf, '--check', session), /格式或顺序/);
  assert.equal(reads.length, count);
});
