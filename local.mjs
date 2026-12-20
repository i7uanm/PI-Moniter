#!/usr/bin/env node
// On-device PI Moniter. The only listener is the numeric IPv4 loopback.
// No tunnel, web socket, remote asset, sync job or cloud dependency.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {localLimit} from './source.mjs';
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {readFile,mkdir,access} from 'node:fs/promises';
import {join,resolve,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {serialize,deserialize} from 'node:v8';
import {createViews} from './bridge/views.mjs';
import {originals} from './originals.mjs';
import {iconResponse} from './icons.mjs';
import {MonitorAPI} from './store.mjs';
import {config,openURL,setup,writer} from './pi.mjs';

class LocalDB {
  constructor(path){
    this.db=new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v BLOB NOT NULL)');
    this.find=this.db.prepare('SELECT v FROM kv WHERE k=?');
    this.save=this.db.prepare('INSERT OR REPLACE INTO kv (k,v) VALUES (?,?)');
  }
  get(k){
    if(Array.isArray(k))return new Map(k.map(key=>[key,this.get(key)]));
    const item=this.find.get(k);
    return item?deserialize(item.v):undefined;
  }
  put(k,v){this.save.run(k,serialize(v));}
  async transaction(fn){
    if(this.db.isTransaction)return fn(this);
    this.db.exec('BEGIN IMMEDIATE');
    try{const value=await fn(this);this.db.exec('COMMIT');return value;}
    catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  close(){this.db.close();}
}

const types={'.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const pageHeaders={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const failure=(status,error)=>Response.json({error},{status});
async function route(req,api,base,proof,conf,views){
  if(req.headers.host!==base.host||req.headers.origin&&req.headers.origin!==base.origin||
    !['none','same-origin',undefined].includes(req.headers['sec-fetch-site']))return failure(403,'仅允许本机同源请求');
  if(!/^\/(?!\/)/.test(req.url))return failure(400,'无效地址');
  const url=new URL(req.url,base),path=url.pathname;
  if(url.origin!==base.origin)return failure(403,'仅允许本机地址');
  if(req.method==='GET'&&path==='/health'){
    const nonce=url.searchParams.get('nonce');
    return Response.json({app:'pi-moniter-local',version:2,proof:nonce&&/^[a-f0-9-]{36}$/.test(nonce)?proof(nonce):undefined});
  }
  if(path==='/api/views')return views(req,url,base);
  if(req.method==='GET'&&path.startsWith('/api/originals/'))return originals(conf,url);
  if(req.method==='GET'&&(path==='/api/icons'||path.startsWith('/api/icons/')))return iconResponse(path,conf);
  if(!path.startsWith('/api/')){
    if(req.method!=='GET')return failure(405,'无效操作');
    const file=path==='/'?'index.html':path.slice(1);
    const type=types[extname(file)];
    if(!type||!/^[a-z0-9_-]+\.[a-z]+$/i.test(file))return failure(404,'文件不存在');
    const data=await readFile(new URL('./public/'+file,import.meta.url)).catch(()=>null);
    return data?new Response(data,{headers:{'Content-Type':type}}):failure(404,'文件不存在');
  }
  const headers=new Headers(),parts=[];
  if(req.method==='POST'&&path==='/api/event'){
    if(!api.verify(req.headers.authorization||''))return failure(403,'仅本机同步器可写入');
    if(!/^application\/json\b/i.test(req.headers['content-type']||''))return failure(415,'需要 JSON');
    let size=0;
    for await(const part of req){
      if((size+=part.byteLength)>localLimit)return failure(413,'预览过大');
      parts.push(part);
    }
    headers.set('authorization',req.headers.authorization);
  }else if(req.method!=='GET')return failure(405,'本机网页只读');
  return api.fetch(new Request(url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined}));
}

export async function listen(conf=config()){
  const base=new URL(conf.url);
  if(!conf.local||base.hostname!=='127.0.0.1'||base.protocol!=='http:')throw Error('只支持本机回环地址。');
  await mkdir(conf.dir,{recursive:true,mode:0o700});
  if(!conf.test)try{await access(join(conf.dir,'writer.json'));}catch{await setup(conf);}
  const auth=Buffer.from('Bearer '+await writer(conf));
  const verify=value=>{
    const input=Buffer.from(value);
    return input.length===auth.length&&timingSafeEqual(auth,input);
  };
  const proof=nonce=>serverProof(auth,nonce);
  const storage=new LocalDB(join(conf.dir,'jobs.sqlite'));
  let chain=Promise.resolve();
  const api=new MonitorAPI({storage,blockConcurrencyWhile:fn=>{
    // Port changes may temporarily leave two listeners on the same database.
    // Lock before reading the index so concurrent updates cannot lose a job.
    const work=chain.then(()=>storage.transaction(fn));chain=work.catch(()=>{});return work;
  }},verify,true);
  const views=createViews(conf);
  const server=createServer(async(req,res)=>{
    try{
      const result=await route(req,api,base,proof,conf,views);
      const body=result.bytes instanceof Uint8Array?result.bytes:Buffer.from(await result.arrayBuffer());
      res.writeHead(result.status,{...pageHeaders,...Object.fromEntries(result.headers)});res.end(body);
    }catch{
      if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});
      res.end('{"error":"本机请求失败"}');
    }
  });
  server.on('close',()=>storage.close());
  await new Promise((done,fail)=>{
    server.once('error',fail);server.listen(Number(base.port),'127.0.0.1',()=>{server.off('error',fail);done();});
  }).catch(e=>{storage.close();throw e;});
  return server;
}

function serverProof(auth,nonce){
  return createHmac('sha256',auth).update('PI Moniter local v2/'+nonce).digest('hex');
}
export async function ready(conf){
  const nonce=randomUUID();
  const health=await fetch(conf.url+'/health?nonce='+nonce,{redirect:'error',signal:AbortSignal.timeout(1500)})
    .then(r=>r.ok?r.json():null).catch(()=>null);
  return health?.app==='pi-moniter-local'&&health.version===2&&
    health.proof===serverProof('Bearer '+await writer(conf),nonce);
}

export async function openLocal(conf=config(),launch=true){
  let server;
  try{server=await listen(conf);}
  catch(e){
    if(e.code!=='EADDRINUSE')throw e;
    if(!await ready(conf))throw Error('本机端口已被其他程序占用。');
  }
  console.log((server?'本机服务已启动　':'本机服务已在运行　')+conf.url+'/');
  if(server){
    const end=()=>server.close();
    process.once('SIGINT',end);process.once('SIGTERM',end);
  }
  if(launch)await openURL(conf.url+'/');
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  openLocal(config(),process.argv.includes('--open')).catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
}
