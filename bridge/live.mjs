#!/usr/bin/env node
// Local companion. The PI session is the durable outbox. There is no command
// channel from the website and no discovery outside the selected capture root.
import {randomUUID} from 'node:crypto';
import {lstat,readFile,readdir,realpath,writeFile,rename,unlink} from 'node:fs/promises';
import {resolve,join,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {config,writer,request,Rejected,imageURL,validID} from '../pi.mjs';
import {plan,check,emptyTimeline} from './timeline.mjs';

export const pattern=/^pi-([1-9]\d{0,2})-([1-9]\d{0,9})-(\d{13})$/;
const usage='node bridge/live.mjs list | choose | --check SESSION | once SESSION [TASK] | watch SESSION [TASK]';
const name=i=>'e'+String(i).padStart(8,'0');
const canonical=s=>process.platform==='win32'?s.toLowerCase():s;
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const root=conf=>conf.capture||join(conf.dir,'capture');
const stamp=()=>new Date().toISOString();
const privateFile={flag:'wx',mode:0o600};

async function regular(file,max){
  const s=await lstat(file);
  check(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=max);
  return s;
}
async function read(file,max=16384){
  await regular(file,max);
  try{return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));}
  catch {throw Error('无法读取已完成的本机记录。');}
}
async function folder(conf,session){
  check(pattern.test(session));
  // The Windows test TEMP often uses the DOS 8.3 form of the profile name.
  // Normalize the OS-provided temp root only, still reject links below it.
  const home=conf.test?join(await realpath(dirname(conf.dir)),basename(conf.dir)):conf.dir;
  const dir=resolve(conf.capture||join(home,'capture'),session);
  check(canonical(await realpath(dir))===canonical(dir)&&(await lstat(dir)).isDirectory());
  return dir;
}
export async function heartbeat(dir,session){
  const [,slot,pid]=pattern.exec(session);
  const file=join(dir,'heartbeat.json');
  // PCL rewrites the tiny pulse file in place. Retry a partial read.
  for(let i=0;i<4;i++)try{
    const {mtimeMs}=await regular(file,4096);
    const h=await read(file,4096);
    check(h.version===1&&h.instance===+slot&&h.pid===+pid&&natural(h.count)&&h.count<=99999999&&
      natural(h.missed)&&['connected','disconnected'].includes(h.state)&&[undefined,'native','snapshot'].includes(h.source));
    const manual=h.source==='snapshot';
    const fresh=Date.now()-mtimeMs<60000&&mtimeMs<Date.now()+5000;
    return {source:manual?'snapshot':'native',instance:h.instance,count:h.count,missed:h.missed,
      state:manual?'paused':h.state==='connected'&&fresh?'connected':'disconnected',
      stopped:manual?!!h.stopped:h.state==='disconnected',mtime:mtimeMs};
  }catch(e){if(i===3)throw e;await delay(80);}
}
async function list(conf){
  let files;
  try{files=await readdir(root(conf));}catch(e){if(e.code==='ENOENT')return [];throw e;}
  const sessions=[];
  for(const session of files.filter(s=>pattern.test(s))){
    try{
      const dir=await folder(conf,session);
      sessions.push({session,...await heartbeat(dir,session)});
    }catch{console.warn(session+' 暂时不可读');}
  }
  return sessions.sort((a,b)=>b.mtime-a.mtime);
}
async function lock(dir){
  const path=join(dir,'.live.lock');
  try{await writeFile(path,String(process.pid),privateFile);}
  catch(e){
    if(e.code!=='EEXIST')throw e;
    const pid=await read(path,32);
    check(natural(pid)&&pid>0);
    try{process.kill(pid,0);throw Error('已有同步器正在处理该会话。');}
    catch(err){if(err.code!=='ESRCH')throw err;}
    await unlink(path);
    await writeFile(path,String(process.pid),privateFile);
  }
  return ()=>unlink(path);
}
export async function page(dir,state,session,task,beat){
  const key=join(dir,name(state.seq+1));
  const row=await read(key+'.json',40*1024*1024);
  const result=plan(state,row,session,task,beat);
  for(const [requested,suffix,owner] of [
    [row.preview,'.jpg',result.tail],
    [row.maskPreview,'-mask.jpg',result.tail?.mask?.currentOnly||result.tail?.mask?.previewCurrent?result.tail.mask:null]
  ]){
    if(requested!==true||!owner)continue;
    const file=key+suffix;
    await regular(file,2*1024*1024);
    owner.image=await imageURL(file);
  }
  return result;
}
async function commit(file,state){
  const temp=file+'.'+randomUUID()+'.tmp';
  await writeFile(temp,JSON.stringify(state),privateFile);
  await rename(temp,file);
}
async function load(dir,session,task){
  try{
    const data=await read(join(dir,'.live.json'),16*1024*1024);
    check(data.version===1&&data.session===session&&natural(data.seq)&&natural(data.calls)&&validID(data.task));
    if(task&&task!==data.task)throw Error('该会话已绑定任务 '+data.task+'，请沿用该任务。');
    return data;
  }catch(e){if(e.code!=='ENOENT')throw e;}
  return {...emptyTimeline(),version:1,session,task:task||session};
}

export async function run(conf,action,session,task,options={}){
  check(!task||validID(task));
  const dir=await folder(conf,session),dry=action==='--check',watch=action==='watch';
  const release=dry?null:await lock(dir);
  let stop=false,online=false,state,beat,send;
  const cancel=()=>{stop=true;};
  const pulse=async(paused=false)=>{
    const activity=beat.source==='snapshot'?'手动历史快照':paused?'本机同步已停止':
      beat.stopped?'PI 已停止采集':beat.state==='disconnected'?'PI 心跳已过期':'正在监听所选视图';
    await send({uid:randomUUID(),kind:'bridge',task,at:stamp(),source:beat.source,instance:beat.instance,
      state:paused&&beat.state==='connected'?'paused':beat.state,view:state.view,
      activity:activity+' · '+state.calls+' 次记录'+(beat.missed?' · '+beat.missed+' 次未采到':'')});
  };
  try{
    state=dry?emptyTimeline():await load(dir,session,task);
    task=state.task||session;
    const checkpoint=join(dir,'.live.json');
    const token=dry?null:await writer(conf);
    const post=async body=>{
      const res=await request(conf,token,'/api/event',body);
      if(res.ok!==true)throw Error('等待服务器确认。');
    };
    let ready=false,last='',next=0;
    process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
    do{
      beat=await heartbeat(dir,session);
      check(state.seq<=beat.count&&(!state.source||state.source===beat.source));
      state.source=beat.source;
      if(!dry&&!ready){
        await commit(checkpoint,state);
        console.log('已选择 '+session+' → '+task+'　'+conf.url+'/?job='+task+'#process');
      }
      // Retry only network/service failures. Invalid files or client errors
      // stop at the original page. No progress is inferred from a failed send.
      let interrupted=false;
      send=async body=>{
        try{await post(body);}
        catch(e){if(!(e instanceof Rejected))interrupted=true;throw e;}
      };
      try{
        if(!dry&&!ready){
          let current;
          try{current=await request(conf,token,'/api/state?job='+task);}
          catch(e){
            if(e instanceof Rejected&&/^HTTP 404\b/.test(e.message)){
              if(state.seq)throw Error('原任务不存在，检查点已保留。');
              await send({kind:'start',task,at:stamp(),uid:'create_'+session,name:'PixInsight · '+session.split('-').at(-1)});
            }else{if(!(e instanceof Rejected))interrupted=true;throw e;}
          }
          if(current){
            const j=current.job;
            check(j?.id===task);
            if(j.processes?.some(p=>p.source&&p.source!==beat.source&&p.source!=='archive'))
              throw Error('任务已使用另一种逐次采集方式，请使用独立任务。');
            if(state.calls&&j.processes?.length<state.calls)throw Error('服务器调用记录比检查点少，请核对原任务。');
          }
          await pulse();
          online=ready=true;next=Date.now()+15000;
        }
        while(state.seq<beat.count&&!stop){
          const batch=await page(dir,state,session,task,beat);
          if(!dry){
            for(const e of batch.events)await send(e);
            await commit(checkpoint,batch.state);
            console.log(name(batch.state.seq)+'　'+batch.state.view+'　累计 '+batch.state.calls+' 条逐次记录');
          }
          state=batch.state;
        }
        const signature=[beat.state,beat.missed,state.seq].join('/');
        if(!dry&&(last!==signature||beat.state==='connected'&&Date.now()>=next)){
          await pulse();
          last=signature;next=Date.now()+15000;
        }
        if(!watch||stop||beat.stopped||options.finished?.(beat))break;
        await options.progress?.(state,beat);
        await delay(650);
      }catch(e){
        if(!watch||!interrupted||stop)throw e;
        if(options.reconnect)await options.reconnect(beat);
        console.warn('暂时无法同步，将按原编号重试。');
        if(!ready)await delay(5000);
        else await delay(3000);
      }
    }while(!stop);
    if(dry)console.log('离线检查通过。'+state.seq+' 页，'+state.calls+' 条逐次记录。');
    else console.log('已确认至第 '+state.seq+' 页，累计 '+state.calls+' 条逐次记录。');
    return state;
  }finally{
    if(online&&beat.state==='connected')try{await pulse(true);}catch{console.warn('未能发送停止状态，连接会自动过期。');}
    process.off('SIGINT',cancel);process.off('SIGTERM',cancel);
    await release?.();
  }
}

async function main([action,session,task,...extra]){
  const conf=config();
  if(!action||['--help','-h'].includes(action))return console.log(usage);
  if(['list','choose'].includes(action)){
    const sessions=await list(conf);
    sessions.forEach((s,i)=>console.log(i+1+'　'+s.session+'　'+(s.source==='snapshot'?'手动快照':s.state==='connected'?'原生采集中':'原生离线')+'　'+s.count+' 页'));
    if(!sessions.length)return console.log('暂无采集会话。先在 PI 中启动已签名的 Bridge，或运行 bridge/src/PIHistorySnapshot.js 绑定视图。');
    if(action==='list')return;
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try{
      console.log('仅将所选会话的视图名、可公开参数、预览及蒙版同步到 '+conf.url+'。仅本机浏览器可见。');
      const s=sessions[Number(await rl.question('输入会话序号，回车取消　'))-1];
      if(!s)return;
      session=s.session;
      task=(await rl.question('任务 ID，回车使用已绑定任务或新建独立任务　')).trim()||undefined;
      action='watch';
    }finally{rl.close();}
  }
  if(!pattern.test(session)||!['once','watch','--check'].includes(action)||extra.length||action==='--check'&&task)throw Error(usage);
  await run(conf,action,session,task);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main(process.argv.slice(2)).catch(e=>{
  console.error(e.code?'本机采集目录、文件或会话不可用（'+e.code+'）。':e.message);process.exitCode=1;
});
