// Run with the packaged executable, not the developer's Node on PATH.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,mkdir,readFile,writeFile,cp,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
const out=fileURLToPath(new URL('../output/',import.meta.url));
const payload=process.env.PI_MONITER_TEST_PAYLOAD;
if(!payload)throw Error('Set PI_MONITER_TEST_PAYLOAD to a staged Dashboard bridge/output/payload directory.');
const app=join(payload,'app');
const entry=join(app,'bridge','companion.mjs');
const native=process.argv.includes('--native');
const exe=join(out,'launch-check',"offline test's package",'launch-check.exe');
const start=(...args)=>spawn(native?exe:process.execPath,native?args:['--no-warnings',entry,...args],{stdio:'ignore',windowsHide:true});
const status=child=>once(child,'exit').then(([code])=>code);
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-bundle-')));
const socket=createServer((req,res)=>{assert.equal(req.headers.authorization,undefined);res.end('{}');});
socket.listen(0,'127.0.0.1');await once(socket,'listening');
const port=String(socket.address().port);
const url='http://127.0.0.1:'+port;
process.env.PI_MONITER_LOCAL=url;
process.env.TMP=process.env.TEMP=process.env.TMPDIR=root;
process.env.PATH=dirname(process.execPath);
const dir=join(root,'pi-moniter-test-'+port);
const {session}=JSON.parse(await readFile(join(out,'smoke','result.json'),'utf8'));
const copy=join(dir,'capture',session);
await mkdir(copy,{recursive:true});
await cp(join(out,'smoke',session),copy,{recursive:true,filter:f=>!f.includes('.live.')});
const pulse=async (state,count)=>writeFile(join(copy,'heartbeat.json'),JSON.stringify({
  version:1,instance:+session.split('-')[1],pid:+session.split('-')[2],state,count,missed:0,source:'native'
}));
const check=async(fn)=>{
  for(let i=0;i<90;i++){
    try{const v=await fn();if(v)return v;}catch{}
    await wait(150);
  }
  throw Error('Timed out waiting for packaged companion');
};
const read=async()=> (await (await fetch(url+'/api/state')).json()).job;
const stopped=async server=>{const done=once(server,'close');server.close();await done;};
try{
  await pulse('connected',1);
  assert.equal(await status(start('watch',port,session)),12);
  await stopped(socket);
  const child=start('watch',port,session),done=status(child);
  await check(async()=> (await read()).bridge.state==='connected');
  await pulse('connected',4);
  const job=await check(async()=>{const j=await read();return j.processes.length===2&&j;});
  assert.equal(job.id,session);
  const second=job.processes.at(-1);
  assert.match((await (await fetch(url+second.code)).json()).instance,/0\.42/);
  assert.equal((await fetch(url+second.mask.src)).status,200);
  assert.equal((await fetch(url+'/source.js')).status,200);
  await pulse('disconnected',7);
  assert.equal(await done,0);
  const final=await read();assert.equal(final.bridge.state,'disconnected');
  assert.equal(await status(start('watch',port,session)),0);
  assert.equal((await read()).processes.length,final.processes.length);
  console.log(JSON.stringify({ok:true,native,port,calls:final.processes.length,conflict:true,autoStart:true,source:true,mask:true,replay:true,root}));
}finally{
  if(socket.listening)await stopped(socket);
  // Only the throwaway database is in this directory. The embedded service
  // closes it automatically once no browser or watcher is active.
}
