import {validCode,localLimit} from './source.mjs';
function scriptMeta(process,code,details){
  if(process!=='Script')return {};
  const feature=code?.script?.match(/^\s*#feature-id\s+([\w-]{1,80})\b/m)?.[1];
  const file=code?.instance?.match(/\.filePath\s*=\s*"[^"\n]*[\\/]([\w-]{1,80})\.js"/i)?.[1];
  const name=feature||file||details?.['名称'];
  const icon=code?.script?.match(/^\s*#feature-icon\s+(?:[^\s]*\/)?([\w-]{1,80})\.(?:svg|png)\b/im)?.[1];
  return {scriptName:typeof name==='string'&&/^[\w-]{1,80}$/.test(name)?name:undefined,scriptIcon:icon};
}
const json = (v,status=200) => Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const err = (error,status=400) => json({error},status);
const token = () => crypto.randomUUID().replaceAll('-','');
const keyRE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const label = (x,n=80) => typeof x==='string' && x.trim() && x.length<=n && !/[\x00-\x1f]|[a-z]:[\\/]|\\\\|file:\/\//i.test(x);
const valid = x => typeof x==='string' && keyRE.test(x);
const chunk=96*1024;
const summary=({id,name,rev,updated,phase,status,percent})=>({id,name,rev,updated,phase,status,percent});

function decodeImage(s) {
  if(typeof s!=='string'||s.length>2800000)return null;
  const m=/^data:image\/(jpeg|png);base64,/.exec(s);
  if(!m)return null;
  let b;
  try{
    const raw=s.slice(m[0].length);
    if(Uint8Array.fromBase64)b=Uint8Array.fromBase64(raw);
    else {
      const bytes=atob(raw);
      b=new Uint8Array(bytes.length);
      for(let i=0;i<b.length;i++)b[i]=bytes.charCodeAt(i);
    }
  }catch{return null}
  if(b.length>2097152||b.length<24)return null;
  const dv=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(m[1]==='png'?dv.getUint32(0)!==0x89504e47:dv.getUint16(0)!==0xffd8)return null;
  return {mime:'image/'+m[1],b};
}

export class MonitorAPI {
  constructor(ctx,verify,local=false){this.ctx=ctx;this.verify=verify;this.local=local;}
  async fetch(req) {
    const u=new URL(req.url),path=u.pathname,db=this.ctx.storage,now=Date.now(),writer=this.verify(req.headers.get('Authorization')||'');
    if(this.local&&req.method!=='GET'&&path!=='/api/event')return err('本机不需要配对',404);
    const sid=(req.headers.get('cookie')||'').match(/(?:^|;\s*)pi_view=([0-9a-f]{32})(?:;|$)/)?.[1];
    const secure=u.protocol==='https:'?'; Secure':'';
    const cookie=v=>'pi_view='+v+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+(v?1209600:0)+secure;
    if(req.method==='POST' && path==='/api/pair' && writer){
      const code=token().slice(0,12);
      await db.put('invite',{code,expires:now+180000});
      return json({code});
    }
    if(req.method==='POST'&&path==='/api/login'){
      if(Number(req.headers.get('content-length'))>256)return err('配对码过长');
      const code=(await req.json().catch(()=>null))?.code;
      if(typeof code!=='string'||!/^[a-f0-9]{12}$/.test(code))return err('请输入 12 位配对码',403);
      const sid=token();
      const ok=await db.transaction(async tx=>{
        const inv=await tx.get('invite');
        if(!inv||inv.expires<=now||!this.ctx.compareCode(inv.code,code))return false;
        await tx.delete('invite'); await tx.put('session:'+sid,now+1209600000);return true;
      });
      if(!ok)return err('配对码已过期或已使用，请在本机重新生成',403);
      const r=json({ok:true});r.headers.set('Set-Cookie',cookie(sid));return r;
    }
    if(!writer&&!this.local) {
      const expiry=sid?await db.get('session:'+sid):0;
      if(!(expiry>now)){if(expiry)await db.delete('session:'+sid);return err('请先在本机配对',401);}
    }
    if(req.method==='POST'&&path==='/api/logout'){
      if(sid)await db.delete('session:'+sid);
      const r=json({ok:true});r.headers.set('Set-Cookie',cookie(''));return r;
    }
    if(req.method==='POST'&&path==='/api/event'){
      if(!writer)return err('只读会话',403);
      if(+req.headers.get('content-length')>(this.local?localLimit:5750000))return err('预览过大',413);
      const ev=await req.json().catch(()=>null);
      if(!valid(ev?.task)||!valid(ev.uid)||!Number.isFinite(Date.parse(ev.at)))return err('无效的任务标识或时间');
      if(ev.code!==undefined&&(!this.local||!['process','attachCode'].includes(ev.kind)||!validCode(ev.code)))return err('代码仅限本机，请检查格式与大小');
      const withPicture=ev.kind==='image'||ev.kind==='process'&&ev.image!=null;
      const pic=withPicture?decodeImage(ev.image):null;
      if(withPicture&&!pic)return err('需要 2 MiB 内的 PNG 或 JPEG');
      const stencil=ev.kind==='process'&&ev.mask?.image!=null?decodeImage(ev.mask.image):null;
      if(ev.kind==='process'&&ev.mask?.image!=null&&!stencil)return err('蒙版预览无效');
      return this.ctx.blockConcurrencyWhile(async()=>{
        try{return await this.record(ev,pic,stencil)}catch{return err('保存失败，请重试',503)}
      });
    }
    if(req.method==='GET'&&path==='/api/state'){
      const {version,jobs}=await db.get('index')||{version:0,jobs:[]};
      const id=u.searchParams.get('job')||jobs[0]?.id;
      if(id&&!jobs.some(j=>j.id===id))return err('未找到任务',404);
      if(u.searchParams.get('v')===String(version))return new Response(null,{status:204});
      const job=id?await db.get('job:'+id):null;
      if(job){
        const bridge=await db.get('bridge:'+id);
        if(bridge)job.bridge=bridge;
        job.rev=jobs.find(j=>j.id===id).rev;
      }
      return json({version,jobs,job});
    }
    const codePath=/^\/api\/code\/([\w-]+)\/([\w-]+)$/.exec(path);
    if(this.local&&req.method==='GET'&&codePath){
      const code=await db.get('code:'+codePath[1]+':'+codePath[2]);
      return code?json(code):err('没有保存源码',404);
    }
    const params=/^\/api\/parameters\/([\w-]+)\/([\w-]+)$/.exec(path);
    if(req.method==='GET'&&params){
      const details=await db.get('params:'+params[1]+':'+params[2]);
      return details?json(details):err('未记录参数',404);
    }
    const route=/^\/api\/(image|mask)\/([\w-]+)\/([\w-]+)$/.exec(path);
    if(req.method==='GET'&&route){
      const key=(route[1]==='mask'?'mask:':'picture:')+route[2]+':'+route[3],info=await db.get(key);
      if(!info)return err('图像不存在',404);
      const parts=Array.from({length:info.parts},(_,i)=>key+':'+i);
      const data=await db.get(parts);
      return new Response(new Blob(parts.map(k=>data.get(k)),{type:info.mime}),{headers:{
        'Content-Type':info.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'
      }});
    }
    return err('请求不存在',404);
  }
  async record(e,pic,stencil){
    const db=this.ctx.storage, index=await db.get('index')||{version:0,jobs:[]};
    const k='job:'+e.task;
    let job=await db.get(k);
    if(job?.events.some(t=>t.uid===e.uid))return json({ok:true,version:index.version});
    const at=new Date(e.at).toISOString();
    const v={uid:e.uid,kind:e.kind,at};
    if(e.kind==='start'){
      if(job)return err('该任务已存在，请使用独立的版本标识',409);
      if(!label(e.name))return err('请使用简短的项目名');
      job={id:e.task,name:e.name,status:'running',percent:0,started:at,phase:'开始处理',nodes:[],events:[],pairs:[],rev:0};
      v.message=e.name;
    }else if(!job)return err('请先使用 start 创建任务',409);
    const slot=index.jobs.find(j=>j.id===job.id);
    if(slot)job.rev=slot.rev;
    // Enrich existing calls without creating fictitious process events or
    // moving an archived project to the top of the list.
    if(this.local&&e.kind==='attachCode'){
      const call=job.processes?.find(c=>c.id===e.id);
      if(!slot||!call||call.process!==e.process||call.target!==e.target||!validCode(e.code))
        return err('原调用不匹配',409);
      const key='code:'+job.id+':'+e.id;
      if(call.code){
        const old=await db.get(key);
        return JSON.stringify(old)===JSON.stringify(e.code)?json({ok:true,version:index.version}):err('该调用已有源码',409);
      }
      Object.assign(call,scriptMeta(call.process,e.code));
      call.code='/api/code/'+job.id+'/'+e.id;
      job.codeRevision=(job.codeRevision||0)+1;
      slot.rev=++job.rev;index.version++;
      await db.transaction(async tx=>{
        await tx.put(key,e.code);await tx.put(k,job);await tx.put('index',index);
      });
      return json({ok:true,version:index.version});
    }
    if(e.kind==='bridge'){
      const {source,instance,state,view,activity}=e;
      if(!['native','pjsr','snapshot'].includes(source)||!['connected','paused','disconnected'].includes(state)
        ||!Number.isInteger(instance)||instance<0||instance>65535||source==='snapshot'&&state==='connected'
        ||view!==undefined&&!label(view)||activity!==undefined&&!label(activity,160)
        ||e.message!==undefined&&!label(e.message,400))return err('采集状态无效');
      const stamp='bridge:'+job.id;
      const last=await db.get(stamp);
      if(last&&last.state==='connected'&&Date.now()-Date.parse(last.at)<60000&&
        (source!==last.source||instance!==last.instance))return err('该任务有其他采集来源在线',409);
      // A heartbeat only updates the index and a small, expiring status.
      // Delayed packets must not promote an old job or replace a newer pulse.
      if(!e.message){
        if(last&&Date.parse(last.at)>Date.parse(at))return json({ok:true,version:index.version});
        slot.rev++;index.version++;
        await db.transaction(async tx=>{
          await tx.put(stamp,{source,instance,state,view,activity,at});
          await tx.put('index',index);
        });
        return json({ok:true,version:index.version});
      }
    }
    if(!this.local&&job.events.length>=500)return err('该任务已达 500 条，请另起版本',409);
    job.processes??=[];
    const exists=id=>job.nodes.some(n=>n.id===id);
    const known=id=>exists(id)||job.processes.some(n=>n.id===id);
    const hasPhoto=id=>exists(id)||job.processes.some(n=>n.id===id&&n.src);
    switch(e.kind){
      case 'start':break;
      case 'bridge':v.message=e.message;break;
      case 'step':
        if(!label(e.phase)||!label(e.message,400)||!Number.isFinite(e.percent)||e.percent<0||e.percent>100)return err('检查进度和阶段说明');
        job.percent=e.percent;job.phase=e.phase;job.status='running';v.message=e.message;
        break;
      case 'image':
        if(!valid(e.id)||!label(e.name)||known(e.id))return err('图像名称无效或 ID 重复',409);
        if(!Array.isArray(e.parents)||e.parents.length>16||!e.parents.every(p=>p&&exists(p.id)&&label(p.op,50)))return err('请先提交每个父节点并注明处理操作');
        job.nodes.push({id:e.id,name:e.name,parents:e.parents.map(({id,op})=>({id,op})),status:'done',at,src:'/api/image/'+job.id+'/'+e.id});
        v.node=e.id;v.message=e.name;break;
      case 'process':{
        if(!valid(e.id)||known(e.id))return err('请为本次调用使用独立 ID',409);
        if(!label(e.process)||!label(e.output)||!label(e.params,500)||!['done','error'].includes(e.status)
          ||e.message!=null&&!label(e.message,400))return err('请检查进程名、输出、参数和结果');
        if(!Array.isArray(e.inputs)||e.inputs.length>64||!e.inputs.every(known))return err('输入需要引用已提交的图片或调用');
        if(e.stage!=null&&!exists(e.stage))return err('总览阶段不存在');
        if(e.durationMs!=null&&!(Number.isSafeInteger(e.durationMs)&&e.durationMs>=0))return err('无效的调用时长');
        const {id,process,output,params,inputs,status,durationMs,stage,message,source,historyIndex}=e;
        if(source!==undefined&&!['native','pjsr','archive','snapshot'].includes(source)
          ||historyIndex!==undefined&&(!Number.isSafeInteger(historyIndex)||historyIndex<0))return err('来源或历史序号无效');
        if(source&&source!=='archive'){
          const last=await db.get('bridge:'+job.id);
          if(last&&last.state==='connected'&&Date.now()-Date.parse(last.at)<60000&&source!==last.source)
            return err('该任务有其他采集来源在线',409);
        }
        if(e.target!=null&&!label(e.target)||e.action!=null&&!label(e.action))return err('目标视图或执行方式无效');
        if(e.details!=null&&(typeof e.details!=='object'||Array.isArray(e.details)||JSON.stringify(e.details).length>24000))return err('参数明细过长或格式无效');
        let mask=e.mask;
        if(mask!=null){
          const {name,enabled,inverted,method,ref,currentOnly,previewCurrent}=mask;
          if(!label(name)||[enabled,inverted,currentOnly,previewCurrent].some(v=>v!==undefined&&typeof v!=='boolean')||
            method!==undefined&&!label(method,400)||ref!==undefined&&!known(ref))return err('蒙版信息或来源无效');
          mask={name,enabled,inverted,method,ref,currentOnly,previewCurrent,src:stencil?'/api/mask/'+job.id+'/'+id:undefined};
        }
        const src=pic?'/api/image/'+job.id+'/'+id:undefined;
        job.processes.push({...scriptMeta(process,e.code,e.details),id,process,output,params,inputs,status,durationMs,stage,message,at,src,source,historyIndex,
          target:e.target,action:e.action,mask,code:e.code?'/api/code/'+job.id+'/'+id:undefined,details:e.details?'/api/parameters/'+job.id+'/'+id:undefined});
        v.process=id;
        v.message=process+' · '+output+(status==='error'?'（失败）':'');
        break;
      }
      case 'compare':
        if(!valid(e.id)||!label(e.name)||job.pairs.some(p=>p.id===e.id)||!hasPhoto(e.a)||!hasPhoto(e.b)||e.a===e.b)return err('请选择两张已导入的不同图像和新的对比 ID');
        job.pairs.push({id:e.id,name:e.name,a:e.a,b:e.b});v.pair=e.id;v.message=e.name;break;
      case 'finish': case 'fail':
        if(!label(e.message,400))return err('请简述结果或中断原因');
        if(e.kind==='finish'){job.status='done';job.percent=100;job.phase='处理完成';}
        else{job.status='error';job.phase='处理暂停';}
        v.message=e.message;break;
      default:return err('不支持的事件');
    }
    v.phase=job.phase;v.percent=job.percent;job.events.push(v);
    job.rev++;job.updated=new Date().toISOString();
    index.version++;index.jobs=[summary(job),...index.jobs.filter(j=>j.id!==job.id)];
    if(!this.local&&JSON.stringify(job).length>510000)return err('请另起版本',409);
    await db.transaction(async tx=>{
      if(e.kind==='process'&&e.code)await tx.put('code:'+job.id+':'+e.id,e.code);
      if(e.kind==='process'&&e.details)await tx.put('params:'+job.id+':'+e.id,e.details);
      for(const [prefix,blob] of [['picture:',pic],['mask:',stencil]]){
        if(!blob)continue;
        const key=prefix+job.id+':'+e.id;
        const parts=Math.ceil(blob.b.byteLength/chunk);
        for(let i=0;i<parts;i++)await tx.put(key+':'+i,blob.b.slice(i*chunk,(i+1)*chunk).buffer);
        await tx.put(key,{parts,mime:blob.mime});
      }
      await tx.put(k,job); await tx.put('index',index);
    });
    return json({ok:true,version:index.version});
  }
}
