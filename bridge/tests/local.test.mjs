// Offline HTTP integration, deliberately independent of user settings and databases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readdir, unlink, rmdir } from 'node:fs/promises';
import { listen } from '../../local.mjs';
import { request,writer,config,productionConfig } from '../../pi.mjs';

test('on-device UI, write boundary, stable event IDs, heartbeats, persistence',async t=>{
  if(!process.env.PI_MONITER_LOCAL)assert.equal(config().url,productionConfig().url);
  const dir=await mkdtemp(join(tmpdir(),'pimon-integration-'));
  const c={dir,url:'http://127.0.0.1:18794',test:true,local:true};
  let server;
  async function close(){
    if(!server?.listening)return;
    const end=once(server,'close');server.close();await end;
  }
  t.after(async()=>{
    await close();
    for(const f of await readdir(dir))if(/^jobs\.sqlite(?:-wal|-shm)?$/.test(f))await unlink(join(dir,f));
    await rmdir(dir);
  });
  server=await listen(c);
  assert.equal(server.address().address,'127.0.0.1');
  const get=async path=>fetch(c.url+path);
  assert.equal((await get('/')).status,200);
  assert.equal((await get('/api/state')).status,200);
  assert.equal((await get('/writer.json')).status,404);
  assert.equal((await fetch(c.url+'/api/event',{method:'POST'})).status,403);
  assert.equal((await fetch(c.url+'/api/pair',{method:'POST'})).status,405);
  assert.equal((await fetch(c.url+'/api/state',{headers:{origin:'https://invalid.example'}})).status,403);
  const send=async item=>request(c,await writer(c),'/api/event',{task:'sample',at:new Date().toISOString(),uid:randomUUID(),...item});
  await send({kind:'start',name:'demo'});
  await send({kind:'step',phase:'General',percent:33,message:'test'});
  const tick={state:'connected',instance:2,source:'native',view:'M',kind:'bridge'};
  const state=async()=> (await get('/api/state')).json();
  const before=await state();
  await send(tick);await send(tick);
  const current=await state();
  assert.equal(current.job.updated,before.job.updated);
  assert.equal(current.job.rev,before.job.rev+2);
  assert.equal(current.job.bridge.view,'M');
  assert.equal(current.job.events.length,2);
  assert.equal((await get('/api/state?v='+current.version)).status,204);
  await assert.rejects(send({...tick,source:'pjsr'}),/409/);
  const proc={kind:'process',uid:'same',id:'proc1',process:'PixelMath',output:'View',params:'0.42',
    message:'input missing',details:{expression:'0.42'},inputs:[],source:'native',historyIndex:1,status:'done',
    mask:{name:'M',currentOnly:true,inverted:true}};
  await send(proc);await send(proc);
  await send({...tick,state:'paused'});
  await close();server=await listen(c);
  const {job}=await state();
  assert.equal(job.bridge.state,'paused');
  assert.equal(job.percent,33);
  assert.equal(job.processes.length,1);
  assert.equal(job.processes[0].mask.currentOnly,true);
  assert.equal(job.processes[0].historyIndex,1);
  assert.deepEqual(await (await get(job.processes[0].details)).json(),{expression:'0.42'});
});
