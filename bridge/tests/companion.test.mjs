import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm,realpath,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {productionConfig,writer,request} from '../../pi.mjs';
import {listen,ready} from '../../local.mjs';
import {dashboard,ensure,main} from '../companion.mjs';
import {run} from '../live.mjs';

const session='pi-2-'+process.pid+'-1797771234567';
async function fixtures(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'pi-moniter-offline-')));
  const servers=[];
  t.after(async()=>{
    for(const s of servers)if(s.listening){const end=once(s,'close');s.close();await end;}
    await rm(root,{recursive:true,force:true});
  });
  const factory=async port=>{
    const c=productionConfig(root,port);
    const s=await listen(c);servers.push(s);
    return {c,s};
  };
  return {root,servers,factory};
}

test('port switch retains data, source and credentials, even with two open dashboards',async t=>{
  const {root,factory}=await fixtures(t);
  assert.equal(productionConfig(root).url,'http://127.0.0.1:8796');
  const {c:a}=await factory(18761),{c:b}=await factory(18762);
  await ensure(a);assert.equal(productionConfig(root).url,a.url);
  const token=await writer(a);
  const send=(c,e)=>request(c,token,'/api/event',{task:'case1',at:new Date().toISOString(),uid:randomUUID(),...e});
  await send(a,{kind:'start',name:'offline'});
  const code={instance:'var P = new Script;\n',script:'#engine v8\r\n// 中文\n'+
    'let text = "</pre><img src=x>";\n'.repeat(7000),origin:'provided'};
  const proc={kind:'process',source:'native',inputs:[],id:'p1',process:'Script',params:'ok',status:'done',output:'N',target:'N'};
  await send(a,{...proc,code});
  await ensure(b);assert.equal(productionConfig(root).url,b.url);assert.equal(await writer(b),token);
  await send(b,{...proc,id:'p2'});
  await send(b,{kind:'attachCode',id:'p2',target:'N',process:'Script',code});
  await assert.rejects(send(b,{kind:'attachCode',id:'p2',target:'N',process:'Script',code:{instance:'fake'}}),/409/);
  const {job}=await request(a,token,'/api/state?job=case1');
  assert.equal(job.processes.length,2);
  assert.equal(job.events.length,3);
  assert.ok(!JSON.stringify(job).includes('let text'));
  for(const p of job.processes)assert.deepEqual(await request(b,token,p.code),code);
  assert.equal((await fetch(b.url+job.processes[0].code,{headers:{origin:'https://invalid.example'}})).status,403);
  await assert.rejects(send(a,{...proc,id:'p3',code:{script:'',origin:'file'}}),/400/);
  assert.equal(dashboard(a,session),a.url+'/?job='+session+'#process');
  for(const p of ['-1','1234?','65536','80','1200 /c'])assert.throws(()=>productionConfig(root,p));
  await assert.rejects(main(['watch','8796','../untrusted']));
  assert.throws(()=>dashboard(a,'a&b'));assert.throws(()=>dashboard({url:'https://invalid.example:1234'}));
});

test('wrong listener gets no task or writer, and cannot change saved port',async t=>{
  const {root,servers,factory}=await fixtures(t);
  const {c}=await factory(18763);await ensure(c);
  const requests=[];
  const foreign=createServer((req,res)=>{
    requests.push({auth:req.headers.authorization,url:req.url});
    res.end('{"app":"pi-moniter-local","version":2,"proof":"not-ours"}');
  });
  foreign.listen(0,'127.0.0.1');servers.push(foreign);await once(foreign,'listening');
  const other=productionConfig(root,foreign.address().port);
  assert.equal(await ready(other),false);
  assert.ok(requests.every(r=>!r.auth&&r.url.startsWith('/health?nonce=')));
  assert.equal(productionConfig(root).url,c.url);
});

test('native watcher sends real page order and script; stop and restart do not duplicate',async t=>{
  const {factory}=await fixtures(t);
  const {c}=await factory(18764);
  const dir=join(c.capture,session);await mkdir(dir,{recursive:true});
  const beat=(count,state='connected')=>writeFile(join(dir,'heartbeat.json'),JSON.stringify({
    version:1,instance:2,pid:process.pid,count,missed:0,state
  }));
  const code={instance:'var P = new PixelMath;\nP.expression = "0.47";\n'};
  const save=(seq,data)=>writeFile(join(dir,'e0000000'+seq+'.json'),JSON.stringify({
    version:1,seq,track:1,viewId:'N',ok:true,capturedAt:new Date().toISOString(),hasMore:false,...data
  }));
  await save(1,{from:-1,nextFrom:0,reason:'bound',baseline:true,historyIndex:0,historyKeys:[],steps:[]});
  await beat(1);
  let published=false;
  const inspect=async state=>{
    if(published)return;
    published=true;assert.equal(state.seq,1);
    await save(2,{from:0,nextFrom:1,historyIndex:1,historyKeys:['abcdef12'],reason:'updated',
      steps:[{process:'PixelMath',index:1,fingerprint:'abcdef12',code}]});
    await beat(2,'disconnected');
  };
  const done=await run(c,'watch',session,session,{progress:inspect});
  assert.equal(done.seq,2);
  await run(c,'watch',session,session);
  const {job}=await request(c,await writer(c),'/api/state');
  assert.equal(job.processes.length,1);assert.equal(job.bridge.state,'disconnected');
  assert.deepEqual(await request(c,await writer(c),job.processes[0].code),code);
  await assert.rejects(access(join(dir,'.live.lock')));
});
