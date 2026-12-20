// Local, on-demand PI IPC. The browser can select a view, never a program,
// script, expression or file name. All script bytes are from this package.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,readFile,writeFile,unlink,rmdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const exec=promisify(execFile);
const errors={
  slot:'未连接到指定 PI 实例，请检查实例号。',
  missing:'该图窗已关闭或改名，请刷新列表。',
  changed:'PI 图窗已变化，请刷新列表后重新选择。',
  expired:'PI 正忙或没有响应，请在空闲时刷新列表。',
  file:'本机暂时无法读取 PI 输出，请重试。',
  size:'显示图超过单张 512 MiB 的传输上限。',
  read:'PI 未能读取此图窗，请在处理结束后重试。'
};
const fail=(status,error)=>Response.json({error},{status});
const idPattern=/^[a-zA-Z_][a-zA-Z0-9_]*$/;
// A transient Windows sharing lock is safe to retry. Never redispatch a PI command.
async function localFile(fn){
  for(let n=0;;n++){
    try{return await fn();}
    catch(e){
      if(!['EACCES','EPERM','EBUSY'].includes(e.code))throw e;
      if(n>=8)throw Error('file');
      await delay(70*(n+1));
    }
  }
}
const validView=v=>v&&idPattern.test(v.id)&&typeof v.id==='string'&&v.id.length<=256&&
  [v.width,v.height,v.channels].every(n=>Number.isSafeInteger(n)&&n>0)&&Number.isSafeInteger(v.index)&&v.index>=0;
async function dispatch(file,slot){
  const exe=join(process.env.ProgramFiles||'C:\\Program Files','PixInsight','bin','PixInsight.exe');
  const {stdout}=await exec(join(process.env.SystemRoot||'C:\\Windows','System32','tasklist.exe'),
    ['/FI','IMAGENAME eq PixInsight.exe','/FO','CSV','/NH'],{windowsHide:true,timeout:5000});
  if(!/PixInsight\.exe/i.test(stdout))throw Error('slot');
  const args=['--automation-mode','--no-focus-stealing','--execute='+slot+':'+file.replaceAll('\\','/')];
  await exec(exe,args,{windowsHide:true,timeout:12000}).catch(()=>{throw Error('slot')});
}
async function run(conf,request,issue){
  const dir=join(conf.dir,'view-'+randomUUID());
  await mkdir(dir,{mode:0o700});
  const file=name=>join(dir,name);
  let completed=false;
  const cleanup=async()=>{
    for(const name of ['image.png','complete.tmp','response.json','request.json','views.js'])
      await localFile(()=>unlink(file(name))).catch(()=>{});
    await rmdir(dir).catch(()=>{});
  };
  try{
    const until=Date.now()+(request.id?90000:18000);
    await writeFile(file('request.json'),JSON.stringify({...request,until}),{mode:0o600,flag:'wx'});
    await copyFile(new URL('views.js',import.meta.url),file('views.js'));
    await issue(file('views.js'),request.slot);
    let result;
    while(Date.now()<until){
      try{result=JSON.parse(await localFile(()=>readFile(file('response.json'),'utf8')));break;}
      catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
      await delay(90);
    }
    if(!result)throw Error('expired');
    completed=true;
    if(result.error)throw Error(result.error);
    if(!request.id)return result;
    if(!validView(result.view)||result.view.id!==request.id||result.stf!==request.stf)throw Error('read');
    if((await localFile(()=>stat(file('image.png')))).size>512*1024*1024)throw Error('size');
    const png=await localFile(()=>readFile(file('image.png')));
    if(png.length<33||png.readUInt32BE()!==0x89504e47||png.readUInt32BE(16)!==request.width||png.readUInt32BE(20)!==request.height)
      throw Error('read');
    return png;
  }finally{
    // A busy PI can receive an expired request later. The script checks its deadline.
    if(completed)await cleanup();
    else setTimeout(cleanup,120000).unref();
  }
}
export function createViews(conf,issue=dispatch){
  const choices=new Map();
  let busy=false;
  return async function readViews(req,url,base){
    if(req.method!=='POST'||req.headers.origin!==base.origin||req.headers['x-pi-moniter']!=='views'||
       req.headers['content-length']!=='0')return fail(403,'请从本机图片对比页发起请求。');
    if(busy)return fail(409,'另一个 PI 图窗正在读取，请稍后重试。');
    const q=url.searchParams, token=q.get('view');
    const slot=Number(q.get('slot'));
    const now=Date.now();
    for(const [key,v] of choices)if(v.expires<=now)choices.delete(key);
    const choice=choices.get(token);
    if(token&&!choice)return fail(410,'图窗列表已过期，请刷新。');
    if(!token&&(!Number.isInteger(slot)||slot<1||slot>256))return fail(400,'PI 实例号范围为 1 至 256。');
    busy=true;
    try{
      if(choice){
        const {request}=choice;
        const bytes=await run(conf,{...request,stf:q.get('stf')==='1'},issue);
        // Send the existing buffer directly, without copying large images into a second Response.
        return {status:200,headers:new Headers({'Content-Type':'image/png','Cache-Control':'no-store'}),bytes};
      }
      const list=await run(conf,{slot},issue);
      if(list.slot!==slot||!Number.isSafeInteger(list.pid)||!Array.isArray(list.views))throw Error('read');
      const views=list.views.filter(validView).map(v=>{
        const ref=randomUUID();
        const {id,width,height,index,channels}=v;
        choices.set(ref,{expires:Date.now()+600000,request:{slot,pid:list.pid,id,width,height,index,channels}});
        return {id,width,height,channels,ref,fresh:!!v.fresh,modified:!!v.modified};
      });
      while(choices.size>4096)choices.delete(choices.keys().next().value);
      return Response.json({slot,views});
    }catch(e){
      return fail(503,Object.hasOwn(errors,e.message)?errors[e.message]:errors.read);
    }finally{busy=false;}
  };
}
