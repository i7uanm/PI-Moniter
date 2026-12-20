// Windows companion. No shell, remote host, script path or command supplied by a web page.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {config,productionConfig,localPort,openURL} from '../pi.mjs';
import {listen,ready} from '../local.mjs';
import {pattern,run} from './live.mjs';

const self=fileURLToPath(import.meta.url);
async function atomic(file,value){
  const tmp=file+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,value,{flag:'wx',mode:0o600});
  await rename(tmp,file);
}
export function settings(port){
  const n=localPort(port);
  if(process.env.PI_MONITER_LOCAL===undefined)return productionConfig(undefined,n);
  const c=config();
  if(c.url!=='http://127.0.0.1:'+n)throw Error('Test port mismatch');
  return c;
}
export async function serve(c){
  const server=await listen(c);
  // The browser polls /api/state. Let an unused embedded service go to sleep.
  let last=Date.now();
  server.on('request',req=>{if(req.url.startsWith('/api/'))last=Date.now();});
  const timer=setInterval(()=>{if(Date.now()-last>15*60000)server.close();},60000);
  server.on('close',()=>clearInterval(timer));
  const close=()=>server.close();
  process.once('SIGTERM',close);process.once('SIGINT',close);
  return server;
}
export async function ensure(c){
  const port=new URL(c.url).port;
  // Only reuse a service that proves possession of this workspace's writer.
  if(!await ready(c)){
    const child=spawn(process.execPath,['--no-warnings',self,'serve',port],
      {windowsHide:true,detached:true,stdio:'ignore'});
    let failed=false;
    child.on('error',()=>{failed=true;});
    child.unref();
    for(let tries=0;;++tries){
      await delay(100);
      if(await ready(c))break;
      if(failed||tries>55||(child.exitCode!==null&&tries>4))
        throw Object.assign(Error('Local port unavailable'),{exitCode:12});
    }
  }
  if(!c.test){
    const file=join(c.dir,'port.txt');
    if((await readFile(file,'utf8').catch(()=>''))!==port)await atomic(file,port);
  }
}
export function dashboard(c,session){
  if(session!==undefined&&!pattern.test(session))throw Error('Invalid session');
  const url=new URL(c.url);
  if(url.origin!=='http://127.0.0.1:'+localPort(url.port)||url.href!==url.origin+'/')throw Error('Invalid address');
  return url.origin+'/'+(session?'?job='+session+'#process':'');
}
function orphaned(session,beat){
  if(beat.state!=='disconnected'||Date.now()-beat.mtime<60000)return false;
  try{process.kill(+pattern.exec(session)[2],0);return false;}
  catch(e){return e.code==='ESRCH';}
}
export async function main([action,port,session,...rest]){
  if(rest.length||!['open','watch','serve'].includes(action)||
     (session!==undefined&&!pattern.test(session))||action==='serve'&&session||action==='watch'&&!session)
    throw Error('Invalid companion arguments');
  const c=settings(port);
  if(action==='serve')return serve(c);
  await ensure(c);
  if(action==='open'){
    if(session){
      for(let i=0;i<25;++i){
        const r=await fetch(c.url+'/api/state?job='+session,{redirect:'error',signal:AbortSignal.timeout(2000)});
        await r.body?.cancel();
        if(r.ok)break;
        if(i===24)session=undefined;
        else await delay(100);
      }
    }
    return openURL(dashboard(c,session));
  }
  const file=join(c.capture||join(c.dir,'capture'),session,'.sync.txt');
  let last='';
  return run(c,'watch',session,session,{
    finished:beat=>orphaned(session,beat),
    progress:async state=>{
      const v=String(state.seq);
      if(v!==last){await atomic(file,v);last=v;}
    },
    reconnect:async beat=>{
      await atomic(file,'retry');last='';
      if(beat.stopped||orphaned(session,beat))throw Error('Session ended, checkpoint retained');
      await ensure(c);
    }
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main(process.argv.slice(2)).catch(e=>{
    console.error('PI Moniter companion failed. Check the local port and session.');
    process.exitCode=e.exitCode||13;
  });
