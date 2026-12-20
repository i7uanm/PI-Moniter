import {t} from './i18n.js';
import {validCode} from './code-format.js';
import {readSource} from './source.js';

const format='pi-moniter-flow',limit=96*1024*1024;
function valid(ok){if(!ok)throw Error(t('流程图文件格式或连接关系无效。'));}
const label=(v,max=512)=>{valid(typeof v==='string'&&v.length<=max);return v;};
function fields(n,ids){
  const {id,x,y}=n;
  valid(typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id));
  valid([x,y].every(a=>Number.isFinite(a)&&Math.abs(a)<=1e7));
  const out={id,name:label(n.name),x,y,status:'done'};
  if(n.status){valid(['done','waiting','running','error'].includes(n.status));out.status=n.status;}
  for(const key of ['process','scriptName','origin','action','target','output','params'])
    if(n[key])out[key]=label(n[key],2048);
  if(n.processInputs!==undefined){
    valid(Array.isArray(n.processInputs)&&n.processInputs.length<=128);
    out.processInputs=n.processInputs.map(p=>{
      valid(p&&typeof p.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.id));
      return {id:p.id,op:label(p.op||t('处理'))};
    });
  }
  if(n.mask?.name)out.mask={name:label(n.mask.name),enabled:n.mask.enabled!==false,
    inverted:!!n.mask.inverted,currentOnly:!!n.mask.currentOnly,previewCurrent:!!n.mask.previewCurrent};
  valid(Array.isArray(n.parents)&&n.parents.length<=128);
  out.parents=n.parents.map(p=>{
    valid(ids.has(p.id)&&id!==p.id);
    return {id:p.id,op:label(p.op||t('处理')),mask:!!p.mask};
  });
  return out;
}
// The top-level list is independent of thumbnails. A general diagram can
// retain a task's calls without inventing links to individual stage images.
function sourceEntry(row,code){
  valid(row && typeof row.id==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(row.id) && validCode(code));
  const record={id:row.id,process:label(row.process),code};
  for(const k of ['scriptName','target','output','stage'])if(row[k])record[k]=label(row[k]);
  return record;
}
export function scopeCalls(nodes,calls,deep,filtered){
  if(!deep&&!filtered)return calls;
  const ids=new Set(nodes.map(n=>n.id));
  if(deep)return calls.filter(c=>ids.has(c.id));
  const linked=new Set(nodes.flatMap(n=>(n.processInputs||[]).map(p=>p.id)));
  return calls.filter(c=>ids.has(c.stage)||linked.has(c.id));
}
function parseSources(data,nodes){
  if(data.sources===undefined)return [];
  valid(Array.isArray(data.sources)&&data.sources.length<=10000);
  const seen=new Set(),byId=new Map(nodes.map(n=>[n.id,n]));
  return data.sources.map(row=>{
    const entry=sourceEntry(row,row?.code);
    valid(!seen.has(entry.id));
    seen.add(entry.id);
    if(data.deep)valid(byId.get(entry.id)?.process===entry.process);
    return entry;
  });
}
export async function collectSources(calls,job,signal,progress=()=>{}){
  const entries=[],available=calls.filter(p=>p.code);
  let bytes=0;
  if(available.length>10000)throw Error(t('代码条目过多，请缩小导出范围。'));
  for(const row of available){
    signal.throwIfAborted();
    progress(entries.length+1,available.length);
    let code;
    try{code=await readSource(row,job,AbortSignal.any([signal,AbortSignal.timeout(30000)]));}
    catch{
      signal.throwIfAborted();
      throw Error(row.id+t(' 的代码读取失败，本次未下载。请重试或取消包含代码。'));
    }
    const entry=sourceEntry(row,code);
    bytes+=new Blob([JSON.stringify(entry)]).size;
    if(bytes>limit)throw Error(t('代码超过 96 MiB，请分支导出。'));
    entries.push(entry);
  }
  return entries;
}
export function parseFlow(data){
  valid(data?.format===format&&data.version===1&&Array.isArray(data.nodes)&&data.nodes.length&&data.nodes.length<=1500);
  const ids=new Set(data.nodes.map(n=>n.id));
  valid(ids.size===data.nodes.length);
  const nodes=data.nodes.map(n=>{
    const out=fields(n,ids);
    if(n.thumbnail){
      const src=label(n.thumbnail,750000);
      valid(src.startsWith('data:image/jpeg;base64,/9j/')&&/^[A-Za-z0-9+/]+={0,2}$/.test(src.slice(23)));
      out.src=src;
    }
    return out;
  });
  // Reject cycles and excess links before the canvas starts layout.
  const children=new Map(nodes.map(n=>[n.id,[]])),degree=new Map();
  let total=0;
  for(const n of nodes){
    degree.set(n.id,n.parents.length);
    total+=n.parents.length;
    for(const p of n.parents)children.get(p.id).push(n.id);
  }
  valid(total<=4000);
  const queue=nodes.filter(n=>!n.parents.length).map(n=>n.id);
  for(const id of queue)for(const child of children.get(id)){
    degree.set(child,degree.get(child)-1);
    if(!degree.get(child))queue.push(child);
  }
  valid(queue.length===nodes.length);
  return {id:'file-'+crypto.randomUUID(),name:label(data.name),nodes,deep:!!data.deep,sources:parseSources(data,nodes),
    star:ids.has(data.star)?data.star:null,highlight:ids.has(data.highlight)?data.highlight:null,
    initial:{cols:data.cols,ordered:!!data.ordered,nodes:nodes.map(({id,x,y})=>[id,{x,y}])}};
}
async function thumbnail(src){
  const img=new Image();
  img.src=src;
  await img.decode();
  const scale=Math.min(1,480/Math.max(img.naturalWidth,img.naturalHeight));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/jpeg',.87);
}
export function createFiles(snapshot,openFile){
  const $=id=>document.getElementById(id);
  const panel=$('filePanel'),pick=$('filePicker'),message=$('fileMessage'),save=$('fileExport');
  const life=new AbortController();
  const bind=(el,type,fn)=>el.addEventListener(type,fn,{signal:life.signal});
  let version=0,info,request;
  const code=$('includeCode'),thumbs=$('includeThumbs');
  function describe(){
    const count=info.calls.filter(c=>c.code).length;
    $('fileCoverage').textContent=info.scope+' · '+count+' / '+info.calls.length+t(' 次调用有代码');
    $('fileHint').textContent=code.checked&&!code.disabled
      ? t('代码以文本保存，可能包含本机路径和注释。分享前请检查。')
      : t('仅保存当前流程图和所选缩略图，文件不含源码和原始影像。');
  }
  bind(code,'change',describe);
  bind($('filesButton'),'click',()=>{
    info=snapshot();
    thumbs.disabled=false;
    code.disabled=!info.calls.some(c=>c.code);
    describe();
    $('fileSummary').textContent=info.name+' · '+(info.deep?t('逐次'):t('总览'))+' · '+info.nodes.length+t(' 个节点');
    save.disabled=!info.nodes.length;
    $('fileImport').disabled=false;message.textContent='';panel.showModal();
  });
  bind($('fileClose'),'click',()=>panel.close());
  bind(panel,'close',()=>{version++;request?.abort();info=null;});
  bind($('fileImport'),'click',()=>pick.click());
  bind(pick,'change',async()=>{
    const file=pick.files[0];pick.value='';
    if(!file)return;
    const ticket=++version;
    try{
      if(file.size>limit)throw Error(t('文件超过 96 MiB。'));
      message.textContent=t('正在检查流程图…');
      const value=parseFlow(JSON.parse(await file.text()));
      if(ticket!==version)return;
      openFile(value);panel.close();
    }catch(e){message.textContent=e instanceof SyntaxError||e instanceof TypeError?t('无法读取，请使用 PI Moniter 导出的 JSON 流程图。'):e.message;}
  });
  bind(save,'click',async()=>{
    const ticket=++version,withImages=thumbs.checked,withCode=code.checked&&!code.disabled;
    const {nodes,calls,jobId,scope,...meta}=info;
    request=new AbortController();
    thumbs.disabled=code.disabled=save.disabled=$('fileImport').disabled=true;
    try{
      if(nodes.length>1500||nodes.reduce((n,v)=>n+(v.parents?.length||0),0)>4000)throw Error(t('图过大，请先选择一条路线再导出。'));
      const sources=withCode?await collectSources(calls,jobId,request.signal,(i,total)=>{
        message.textContent=t('正在保存代码 ')+i+' / '+total;
      }):[];
      const ids=new Set(nodes.map(n=>n.id)),out=[];
      let skipped=0;
      for(const n of nodes){
        if(ticket!==version)return;
        const row=fields({...n,parents:(n.parents||[]).filter(p=>ids.has(p.id))},ids);
        if(withImages&&n.src){
          message.textContent=t('正在生成缩略图 ')+(out.length+1)+' / '+nodes.length;
          try{row.thumbnail=await thumbnail(n.src);}catch{skipped++;}
        }
        out.push(row);
      }
      if(ticket!==version)return;
      const blob=new Blob([JSON.stringify({format,version:1,...meta,nodes:out,sources:sources.length?sources:undefined})],{type:'application/json'});
      if(blob.size>limit)throw Error(t('文件超过 96 MiB，请缩小范围或取消缩略图。'));
      const link=document.createElement('a');
      link.download=meta.name.replace(/[^\p{L}\p{N}._-]+/gu,'_').slice(0,80)+(meta.deep?t('-逐次'):t('-总览'))+(withImages?'':t('-无图'))+'.piflow.json';
      link.href=URL.createObjectURL(blob);link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      const counts=withCode?t('、')+sources.filter(p=>p.code.instance).length+t(' 份 Process 实例、')+
        sources.filter(p=>p.code.script).length+t(' 份 Script 全文'):'';
      message.textContent=t('已导出 ')+out.length+t(' 个节点、')+out.filter(n=>n.thumbnail).length+t(' 张缩略图')+counts+t('。')+
        (skipped?skipped+t(' 张图读取失败，已保留节点。'):'');
    }catch(e){if(ticket===version)message.textContent=e.message;}
    finally{
      if(ticket===version){
        thumbs.disabled=save.disabled=$('fileImport').disabled=false;
        code.disabled=!calls.some(c=>c.code);
      }
    }
  });
  return {destroy(){version++;request?.abort();life.abort();panel.close();}};
}
