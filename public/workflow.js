import {t,locale,note} from './i18n.js';
import {decorate,processName} from './icons.js';
import {sourcePanel,showSources} from './source.js';
import {createFiles,scopeCalls} from './graphfile.js';
import {createFlow} from './flow.js';
import {createRouteSettings,routeNodes,outputRows} from './route.js';

const $=id=>document.getElementById(id);
const elem=(tag,text='',cls='')=>Object.assign(document.createElement(tag),{textContent:text,className:cls});
const view=p=>p.target||t('其他视图');
const neighborhood='@near';
export const serial=i=>String(i+1).padStart(3,'0');
export const isCaptured=p=>p?.source==='native'||p?.source==='pjsr';
export const sourceOf=p=>p?.source==='snapshot'?t('PI 手动快照'):isCaptured(p)?t('PI 采集'):t('历史回放');
export function sourceSummary(rows){
  if(!rows.length)return 'Process';
  const labels=new Set(rows.map(sourceOf));
  if(labels.size===1)return sourceOf(rows[0]);
  return labels.has(t('PI 手动快照'))?t('多种来源'):t('采集与回放');
}
// A mask seen at capture time is not a dependency of an earlier history step.
const isMask=p=>!!p.mask&&!p.mask.currentOnly;
const maskRef=p=>isMask(p)&&!p.mask.previewCurrent?p.mask.ref:undefined;
function button(label,fn,cls=''){
  const b=elem('button',label,cls);
  b.onclick=fn;
  return b;
}
function photo(node,label,open){
  const b=button('',()=>open({...node,name:label}),'proc-photo'),img=new Image();
  img.src=node.src;img.alt=label;
  b.append(img,elem('span',label+'  ↗'));
  return b;
}
function field(box,key,value){
  const row=elem('div','','kv');
  row.append(elem('span',key),value instanceof Node?value:elem('span',String(value)));
  box.append(row);
}
function params(box,data){
  box.replaceChildren();
  for(const [key,val] of Object.entries(data)){
    if(val!==null && typeof val==='object'){
      const d=elem('details');
      d.append(elem('summary',key+' · '+Object.keys(val).length+t(' 项')));
      if(Array.isArray(val)&&val.length&&val.every(x=>x&&typeof x==='object')){
        const table=elem('table'),head=elem('tr');
        const cols=[...new Set(val.flatMap(x=>Object.keys(x)))];
        for(const col of cols)head.append(elem('th',col));
        table.append(head);
        for(const item of val){
          const tr=elem('tr');
          for(const c of cols)tr.append(elem('td',typeof item[c]==='object'?JSON.stringify(item[c]):String(item[c]??'')));
          table.append(tr);
        }
        const wrap=elem('div','','wide');
        wrap.append(table);d.append(wrap);
      }else paramsAppend(d,val);
      d.open=/^(H|K|S|expression|channels|actions|layers)$/i.test(key);
      box.append(d);
    }else field(box,key,val===''?t('（空）'):val);
  }
}
function paramsAppend(parent,data){
  const box=elem('div');
  params(box,data);
  parent.append(box);
}

export function createWorkflow(preview,open,compare){
  const scope=$('branch'),pane=$('detail'),picker=$('calls'),props=$('props');
  let job,processes=[],rows=[],all,flow,deep=false,active=null,branch='',fold=false;
  let renderId=0,selectedKey='',lastRevision='',layoutKey='',following=false;
  const cache=new Map();
  const getRow=id=>rows.find(n=>n.id===id);
  let route,graphRows,nav=[],file=null,fileRoute,pending;
  const settings=createRouteSettings(jump=>{
    if(file){showFile();return;}
    const previous=active;
    refreshRoute();
    if(deep&&route.target?.process&&(jump||previous!==active))select(route.target.id,false,true,false);
    else if(deep&&!route.target&&following&&active!==rows.at(-1)?.id)select(active,false,false,false);
    else layout();
  });
  const corresponding=id=>all.get(id);
  const dependency=(id,title)=>button(title||corresponding(id)?.name||id,()=>{
    if(getRow(id))select(id);
    else preview(id);
  },'ref');
  function detail(){
    const p=processes.find(x=>x.id===active);
    const latest=route.target||processes.at(-1);
    $('followCall').hidden=!deep||!latest;
    $('followCall').setAttribute('aria-pressed',String(following));
    const external=route.target&&!route.target.process;
    $('followCall').textContent=external?t('查看终点'):route.target?t('终点 ')+serial(rows.indexOf(latest)):following?t('跟随最新'):t('最新 ')+serial(processes.length-1);
    $('followCall').title=external?latest.name:route.target?t('定位星标步骤'):following?t('停止跟随，固定在当前调用'):t('前往最新调用并持续跟随');
    pane.hidden=!deep||!p||fold;
    $('fold').hidden=!deep||!p;
    $('fold').textContent=fold?t('显示详情'):t('隐藏详情');
    const i=nav.indexOf(p);
    $('prev').disabled=i<=0;
    $('next').disabled=i<0||i===nav.length-1;
    if(p)picker.value=p.id;
    if(pane.hidden || selectedKey===p.id)return;
    selectedKey=p.id;
    const stamp=++renderId;
    props.replaceChildren();
    props.scrollTop=0;
    const title=elem('h2',processName(p));
    decorate(title,p);
    const status=p.status==='error'?t('失败'):t('已完成');
    const source=sourceOf(p)+(p.source==='native'?t(' · 原生'):p.source==='pjsr'?' · PJSR':'');
    const stampText=p.at?t(' · 记录于 ')+new Date(p.at).toLocaleString(locale,{hour12:false}):'';
    const meta=elem('p',source+' · '+status+stampText+
      (p.durationMs!=null?'  ·  '+p.durationMs+' ms':''),'meta');
    const jumps=elem('div','','jumps'),maskHeader=elem('h3',t('蒙版')),paramHeader=elem('h3',t('进程参数')),codeHeader=elem('h3',t('完整代码'));
    const jump=(target)=>{props.scrollTop=target?target.offsetTop-jumps.offsetHeight-5:0};
    jumps.append(button(t('调用详情'),()=>jump()),button(t('蒙版与来源'),()=>jump(maskHeader)),button(t('进程参数'),()=>jump(paramHeader)),button(t('代码'),()=>jump(codeHeader),'jump-code'));
    props.append(jumps,title,meta);
    const pics=elem('div','','proc-photos'),m=p.mask;
    const maskSource=corresponding(m?.ref),maskPic=m?.src?m:maskSource;
    if(p.src)pics.append(photo(p,p.output,open));
    if(maskPic?.src)pics.append(photo(maskPic,m.currentOnly||m.previewCurrent?t('当前快照 · ')+m.name:m.name+(m.inverted?t(' · 反相前'):t(' · 蒙版')),open));
    if(pics.childElementCount)props.append(pics);
    if(Number.isInteger(p.historyIndex))field(props,t('历史索引'),p.historyIndex);
    if(p.action)field(props,t('执行方式'),note(p.action));
    if(p.target)field(props,t('目标视图'),p.target);
    for(const id of p.inputs){
      const refs=elem('span','','inputActions');
      refs.append(dependency(id));
      if(p.src&&corresponding(id)?.src)refs.append(button(t('与输出对比'),()=>compare(id,p.id),'quickcompare'));
      field(props,t('输入'),refs);
    }
    field(props,p.status==='error'?t('预期输出'):t('输出'),p.output);
    if(p.stage)field(props,t('总览图'),dependency(p.stage));
    props.append(maskHeader);
    if(!m)props.append(elem('p',m===null?t('未使用蒙版'):t('未记录蒙版状态'),'meta'));
    else{
      if(m.currentOnly){
        maskHeader.textContent=t('蒙版 · 当前快照');
        props.append(elem('p',t('仅显示采集时的蒙版快照。本次调用执行时的蒙版状态未知。'),'mask-note'));
      }
      if(m.previewCurrent)props.append(elem('p',t('名称和应用方式来自执行历史。预览和来源为采集时的同名蒙版，历史像素版本未核实。'),'mask-note'));
      field(props,t('名称'),m.name);
      field(props,m.currentOnly?t('快照状态'):t('应用方式'),(m.enabled===false?t('已停用'):m.enabled?t('已启用'):t('启用状态未知'))+
        ' · '+(m.inverted===true?t('反相'):m.inverted===false?t('正向'):t('方向未记录')));
      if(!maskPic?.src)props.append(elem('p',t('没有可核实的蒙版预览'),'meta'));
      props.append(elem('h4',t('生成方式')),elem('p',(isCaptured(p)?note(m.method):m.method)||maskSource?.name||t('未记录生成过程')));
      if(m.ref)props.append(dependency(m.ref,m.currentOnly||m.previewCurrent?t('查看快照来源与参数 ↗'):t('查看蒙版来源与参数 ↗')));
    }
    props.append(codeHeader,sourcePanel(p,job.id));
    props.append(paramHeader,elem('p',p.params==='未取得可公开的参数'?note(p.params):p.params));
    const data=elem('div','','paramlist');
    props.append(data);
    if(p.message)props.append(elem('h3',t('记录说明')),elem('p',isCaptured(p)?note(p.message):p.message));
    if(p.details){
      data.textContent=t('正在读取参数…');
      async function read(){
        try{
          if(!cache.has(p.details)){
            const response=await fetch(p.details,{cache:'no-store'});
            if(!response.ok)throw Error();
            const body=await response.json();
            if(stamp!==renderId)return;
            cache.set(p.details,body);
          }
          if(stamp===renderId){
            const values=cache.get(p.details);
            // Put modified curves before identity tables and interpolation options.
            const entries=Object.entries(values);
            if(p.process==='CurvesTransformation'){
              const priority=([k,v])=>Array.isArray(v)?(v.length>2?0:2):1;
              entries.sort((a,b)=>priority(a)-priority(b));
            }
            params(data,Object.fromEntries(entries));
            if(p.process==='CurvesTransformation')for(const item of data.querySelectorAll('details'))item.open=item.querySelectorAll('tr').length>3;
          }
        }catch{
          if(stamp===renderId)data.replaceChildren(button(t('参数读取失败，点击重试'),read,'ref'));
        }
      }
      read();
    }
  }
  function refreshRoute(){
    route=settings.update(job.id,deep,deep?graphRows:job.nodes,all);
    scope.hidden=!deep||!rows.length||!!route.target;
    if(!deep)return;
    nav=route.target&&!route.dim?processes.filter(p=>route.keep.has(p.id)):processes;
    if(route.target&&(following||!route.dim&&!route.keep.has(active)))active=route.target.process?route.target.id:nav.at(-1)?.id;
    const options=[];
    processes.forEach((p,i)=>{
      if(!route.target||route.dim||route.keep.has(p.id))options.push(new Option(serial(i)+' · '+processName(p)+' · '+p.output,p.id));
    });
    picker.replaceChildren(...options);
    picker.value=active||'';
  }
  function layout(center=false){
    detail();
    let nodes=job.nodes;
    const key=route.target?'route:'+(route.dim?'dim:':'hide:')+(deep?'process:':'general:')+route.target.id:
      deep?'process:'+branch+(branch===neighborhood?':'+active:''):'general';
    if(route.target){
      $('graphInfo').textContent=route.count+' / '+(deep?rows.length+t(' 次调用'):job.nodes.length+t(' 张图片'));
    }else if(deep){
      const focus=getRow(active);
      let primary=rows.filter(n=>!branch||view(n)===branch);
      if(branch===neighborhood&&focus){
        const near=new Set([focus.id,...focus.inputs,maskRef(focus)]);
        const below=rows.filter(r=>r.inputs.includes(active)||maskRef(r)===active);
        for(const ref of below)near.add(ref.id);
        if(maskRef(focus)){
          const origin=getRow(maskRef(focus));
          if(origin)for(const r of rows.filter(v=>view(v)===view(origin)&&rows.indexOf(v)<=rows.indexOf(origin)).slice(-5))near.add(r.id);
        }
        primary=rows.filter(n=>near.has(n.id));
      }
      primary=primary.map(n=>({...n,focus:n.id===active}));
      const ids=new Set(primary.map(n=>n.id));
      const external=new Set(primary.flatMap(p=>p.parents.map(x=>x.id)).filter(id=>!ids.has(id)));
      const sources=[...external].map(id=>({...corresponding(id),parents:[]}));
      nodes=[...sources,...primary];
      if(!branch && graphRows!==rows)nodes.push(graphRows.at(-1));
      const masks=primary.filter(isMask).length;
      const summary=locale==='en-US' ? primary.length+(primary.length===1?' call':' calls')+' · '+masks+(masks===1?' mask':' masks')
        : primary.length+' 次调用 · '+masks+' 次挂载蒙版';
      $('graphInfo').textContent=processes.length?summary:t('尚未记录逐次调用');
    }else $('graphInfo').textContent=nodes.length+t(' 张图片');
    const revision=job.nodes.length+':'+(deep?rows.length:0);
    if(key!==layoutKey||lastRevision!==revision){
      layoutKey=key;lastRevision=revision;
      if(route.target){
        nodes=routeNodes(deep?graphRows:job.nodes,all,route);
        if(deep)for(const n of nodes)n.focus=n.id===active;
      }
      // Dimming keeps the full graph's camera and hand-placed cards. Compact routes get a separate layout.
      const layoutId=route.dim?(deep?job.id+':process:':job.id):deep||route.target?job.id+':'+key:job.id;
      flow.update({id:layoutId,nodes,deep,starId:route.target?.id,
        highlightId:(route.target||route.latest)?.id,highlightLabel:route.target?t('终点'):/^v\d+ final\b/.test(route.latest?.name)?t('成品'):t('最新')});
    }
    flow.mark(deep?active:null,center);
  }
  function select(id,center=true,follow=false,reveal=true){
    if(file)closeFile();
    const n=getRow(id);
    if(!n)return preview(id);
    // Explicit navigation from the console may point outside the filtered graph.
    if(route.target&&!route.dim&&!route.keep.has(id)){
      settings.disable();
      refreshRoute();
    }
    following=follow;
    if(reveal)fold=false;
    active=id;
    if(branch!==neighborhood&&branch&&branch!==view(n))branch=view(n);
    scope.value=branch;
    const url=new URL(location.href);
    if(follow)url.searchParams.delete('call');
    else url.searchParams.set('call',id);
    url.searchParams.set('job',job.id);
    history.replaceState(null,'',url);
    layout(center);
  }
  function update(next,detailed){
    if(file){pending={next,detailed};return;}
    const incoming=next.processes||[];
    const enriched=job&&job.codeRevision!==next.codeRevision;
    if(enriched)selectedKey='';
    const changed=enriched||!job||job.status!==next.status||processes.length!==incoming.length||job.nodes.length!==next.nodes.length;
    const moved=changed&&following&&incoming.length>processes.length;
    const switched=deep!==detailed;
    job=next;
    deep=detailed;
    if(changed){
      processes=incoming;
      rows=processes.map((p,i)=>({...p,name:serial(i)+' · '+p.output,origin:sourceOf(p),
        parents:[...[...new Set(p.inputs)].map(id=>({id,op:processName(p)})),...(maskRef(p)?
          [{id:p.mask.ref,op:p.mask.enabled===false?t('蒙版已停用'):p.mask.inverted?t('反相蒙版'):t('蒙版'),mask:true}]:[])]}));
      graphRows=outputRows(job,rows);
      const groups=new Map();
      for(const r of rows)groups.set(view(r),(groups.get(view(r))||0)+1);
      scope.replaceChildren(new Option(t('当前调用与上下游'),neighborhood),new Option(t('全部视图'),''),...[...groups].map(([g,n])=>new Option(g+' ('+n+')',g)));
      if(rows.length&&(!getRow(active)||moved)){
        const requested=new URLSearchParams(location.search).get('call');
        const explicit=moved?null:getRow(requested);
        following=isCaptured(rows.at(-1))&&(moved||!explicit);
        const initial=explicit||(following?rows.at(-1):rows.find(r=>maskRef(r)&&r.process==='PixelMath')||rows.find(maskRef)||rows.find(isMask)||rows[0]);
        if(!active&&rows.length>25)branch=neighborhood;
        if(moved&&branch!==neighborhood&&branch)branch=view(initial);
        active=initial.id;
        if(moved&&requested){
          const url=new URL(location.href);
          url.searchParams.delete('call');
          history.replaceState(null,'',url);
        }
      }
      scope.value=branch;
      lastRevision='';
    }
    $('detailed').setAttribute('aria-pressed',String(deep));
    $('general').setAttribute('aria-pressed',String(!deep));
    $('nCalls').textContent=rows.length;
    $('graphSource').textContent=sourceSummary(processes);
    $('general').disabled=!job.nodes.length&&deep;
    $('detailed').disabled=!rows.length&&!job.bridge;
    if(changed||switched){
      all=new Map([...job.nodes,...rows].map(n=>[n.id,n]));
      if(deep&&graphRows!==rows){
        const image=graphRows.at(-1);
        all.delete(image.id);
        all.set(image.id,image);
      }
      refreshRoute();
    }
    layout(deep&&(moved||following&&changed));
  }
  const imported=$('closeImport'),fileCode=$('fileCode');
  fileCode.onclick=()=>showSources(file.sources);
  function showFile(value){
    if(value){
      pending??={next:job,detailed:deep};
      file=value;
      file.byId=new Map(file.nodes.map(n=>[n.id,n]));
      imported.hidden=false;
      fileCode.hidden=!file.sources.length;
      fileCode.textContent=t('代码 · ')+file.sources.length;
      document.querySelector('.graphbar .switch').hidden=true;
      scope.hidden=pane.hidden=$('fold').hidden=$('followCall').hidden=true;
      pane.querySelector('.move').hidden=true;
      selectedKey='';renderId++;
    }
    fileRoute=settings.update(file.id,file.deep,file.nodes,file.byId,file.star);
    const target=fileRoute.target?.id;
    const nodes=target?routeNodes(file.nodes,file.byId,fileRoute):file.nodes;
    $('graphInfo').textContent=t('已导入 · ')+file.name+' · '+nodes.length+t(' 个节点');
    imported.title=file.name+t(' · 返回实时流程');
    flow.update({id:file.id,temporary:true,initial:file.initial,nodes,deep:file.deep,starId:target,
      highlightId:target||file.highlight,highlightLabel:target?t('终点'):t('最新')});
    flow.mark(null);
    if(!value)flow.fit();
    if(!value&&file.selected&&!nodes.some(n=>n.id===file.selected))pane.hidden=true;
  }
  function inspectFile(id,magnify){
    const n=file.byId.get(id);
    if(n.src&&(magnify||!n.process))return open(n);
    pane.hidden=false;file.selected=id;
    props.replaceChildren(elem('h2',n.name),elem('p',t('已导入的流程图'),'meta'));
    if(n.src)props.append(photo(n,n.name,open));
    for(const [k,v] of [[t('操作'),processName(n)],[t('目标视图'),n.target],[t('蒙版'),n.mask?.name],[t('参数'),n.params]])if(v)field(props,k,v);
    for(const p of n.parents)field(props,p.op,file.byId.get(p.id).name);
    const entry=file.sources.find(c=>c.id===id);
    if(n.process||entry){
      props.append(elem('h3',t('完整代码')));
      props.append(entry?sourcePanel(entry):elem('p',t('此文件未附带该调用的代码。'),'meta'));
    }
    props.append(button(t('收起详情'),()=>{pane.hidden=true;flow.mark(null);},'ref'));
    props.scrollTop=0;
    flow.mark(id);
  }
  function closeFile(){
    if(!file)return;
    file=null;fileCode.hidden=imported.hidden=true;selectedKey='';layoutKey='';
    document.querySelector('.graphbar .switch').hidden=false;
    pane.querySelector('.move').hidden=false;
    const {next,detailed}=pending;pending=null;
    // Restore the live selection even if no PI event arrived while the file was open.
    deep=!detailed;
    update(next,detailed);
  }
  imported.onclick=closeFile;
  flow=createFlow($('board'),(id,magnify)=>file?inspectFile(id,magnify):
    deep&&!magnify?select(id,false):preview(id),settings.star);
  const files=createFiles(()=>{
    const r=file?fileRoute:route;
    const graph=flow.snapshot(),detailed=file?.deep??deep;
    const filtered=!!r.target&&!r.dim;
    const calls=scopeCalls(graph.nodes,file?file.sources:processes,detailed,filtered);
    const scope=detailed?t('当前画布'):filtered?t('当前路线已关联的调用'):file?t('已导入的代码'):t('整个任务');
    return {...graph,name:file?.name||job.name,deep:detailed,calls,scope,jobId:file?null:job.id,
      star:r.target?.id,highlight:file?file.highlight:r.latest?.id};
  },showFile);
  $('general').onclick=()=>{location.hash='graph'};
  $('detailed').onclick=()=>{location.hash='process'};
  $('fold').onclick=()=>{fold=!fold;layout()};
  $('followCall').onclick=()=>select((route.target||rows.at(-1)).id,true,!!route.target||!following);
  picker.onchange=()=>select(picker.value);
  scope.onchange=()=>{
    branch=scope.value;
    const n=branch&&branch!==neighborhood?rows.find(n=>view(n)===branch):getRow(active);
    if(n)select(n.id,false);
  };
  const step=dir=>{const p=nav[nav.findIndex(x=>x.id===active)+dir];if(p)select(p.id)};
  $('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);
  return {update,select,destroy(){
    fileCode.hidden=imported.hidden=true;fileCode.onclick=imported.onclick=null;
    document.querySelector('.graphbar .switch').hidden=false;
    pane.querySelector('.move').hidden=false;
    renderId++;cache.clear();files.destroy();settings.destroy();flow.destroy();props.replaceChildren();picker.replaceChildren();scope.replaceChildren();
    $('graphInfo').textContent=$('nCalls').textContent='';
    for(const id of ['prev','next','general','detailed','fold','followCall'])$(id).onclick=null;
    picker.onchange=scope.onchange=null;
  }};
}
