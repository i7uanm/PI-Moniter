import {t,locale,note,initializeLanguage} from './i18n.js';
import {createWorkflow,sourceOf,sourceSummary,serial,isCaptured} from './workflow.js';
import {createCompare} from './compare.js';

initializeLanguage();
const $ = id => document.getElementById(id);
const local = location.hostname === '127.0.0.1';
const icons = {
  log:'M3 4h18v16H3z M7 9l3 3-3 3 M13 15h4',
  flow:'M3 9h6v6H3z M15 3h6v6h-6z M15 15h6v6h-6z M9 12h3m3-6h-3v12h3',
  diff:'M12 2v20 M9 5H3v14h6 M15 5h6v14h-6',
  sync:'M3 11a9 9 0 0 1 15-6l2 2 M20 2v5h-5 M21 13a9 9 0 0 1-15 6l-2-2 M4 22v-5h5',
  out:'M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5',
  arrow:'M6 9l6 6 6-6',
  expand:'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  follow:'M3 12a9 9 0 1 1 18 0a9 9 0 1 1-18 0 M8 12l3 3 5-6',
  close:'M5 5l14 14 M19 5 5 19',
  next:'M9 6l6 6-6 6',
};
const svg = k => '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
for (const icon of document.querySelectorAll('i[data-i]')) icon.innerHTML=svg(icon.dataset.i);
const make=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
const time=iso=>new Date(iso).toLocaleTimeString(locale,{hour12:false});
const dateTime=iso=>new Date(iso).toLocaleString(locale,{month:'2-digit',day:'2-digit',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
let job,version,graph,compare,timer,call,chosen=new URLSearchParams(location.search).get('job')||'',pinned='',reverse=true,authed=false;
let bridgeTimer,filmMode='',photos=[],callById=new Map();
const tabs=['console','graph','compare'];
function bridgeStatus(){
  clearTimeout(bridgeTimer);
  const b=job?.bridge;
  $('bridge').hidden=!b;
  if(!b)return;
  const age=Date.now()-Date.parse(b.at);
  const snapshot=b.source==='snapshot';
  const live=!snapshot&&b.state==='connected'&&age<=60000;
  const state=live?'connected':b.state==='paused'?'paused':'disconnected';
  const text=snapshot?t('PI 手动快照'):{connected:t('PI 已连接'),paused:t('PI 采集已暂停'),disconnected:t('PI 连接中断')}[state];
  const info=[snapshot?t('无实时连接'):b.source==='native'?t('原生采集'):b.source==='pjsr'?'PJSR':'',Number.isInteger(b.instance)?t('实例 ')+b.instance:'',b.view,note(b.activity)].filter(Boolean);
  if($('piState').textContent!==text)$('piState').textContent=text;
  $('bridge').dataset.state=state;
  $('piActivity').textContent=$('piActivity').title=(live||snapshot?'':t('上次记录 · '))+info.join(' · ');
  $('piSync').textContent=t('上次同步 ')+(Number.isFinite(age)?dateTime(b.at):t('时间未知'));
  if(live)bridgeTimer=setTimeout(bridgeStatus,60001-Math.max(0,age));
}
function inspect(id){
  if(!callById.has(id))return;
  if(location.hash!=='#process')history.pushState(null,'','#process');
  navigate('process');
  graph.select(id);
}
const outputName=p=>serial(p.index)+' · '+p.process+' · '+p.output;
function navigate(id){
  const tab=id==='process'?'graph':tabs.includes(id)?id:'console';
  for(const b of $('nav').children)b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false');
  for(const t of tabs) $(t).hidden=t!==tab;
  if(!job)return;
  if(tab==='graph'){
    graph??=createWorkflow(preview,openPicture,(a,b)=>{
      history.pushState(null,'','#compare');
      navigate('compare');
      compare.compareInputs(a,b);
    });
    const process=(id==='process'||!job.nodes.length)&&!!(job.processes?.length||job.bridge);
    if(process!==(id==='process'))history.replaceState(null,'',process?'#process':'#graph');
    graph.update(job,process);
  }else if(tab==='compare'){
    compare??=createCompare($('compare'),preview);
    compare.update({...job,nodes:[...job.nodes.map(n=>({...n,name:t('总览 · ')+n.name})),...[...callById.values()].filter(p=>p.src).map(p=>({...p,name:sourceOf(p)+' · '+outputName(p)}))]});
  }else reveal();
}
const route=()=>navigate(location.hash.slice(1));
window.addEventListener('hashchange',route);
for(const b of $('nav').children)b.onclick=()=>{
  location.hash=b.dataset.tab==='graph'&&($('detailed').getAttribute('aria-pressed')==='true'||filmMode==='outputs')&&job?.processes?.length?'process':b.dataset.tab;
};
function preview(id){
  const n=job?.nodes.find(x=>x.id===id)||callById.get(id);
  if(n?.src)openPicture(n.process?{...n,name:sourceOf(n)+' · '+outputName(n)}:n);
}
function openPicture(n){
  $('zoomName').textContent=n.name||n.output;
  $('loupe').classList.remove('native');
  $('actual').textContent=t('原始大小');
  $('big').alt=n.name||n.output;
  $('big').src=n.src;
  $('zoom').showModal();
}
$('actual').onclick=()=>{
  $('actual').textContent=$('loupe').classList.toggle('native')?t('适应窗口'):t('原始大小');
};
$('close').onclick=()=>$('zoom').close();
$('zoom').onclick=e=>{if(e.target===$('zoom'))$('zoom').close()};
$('zoom').onclose=()=>$('big').removeAttribute('src');
function reveal(){
  const strip=$('strip'),target=strip.querySelector('[aria-pressed=true]');
  if(!target || !strip.clientWidth)return;
  const x=target.offsetLeft;
  if(x<strip.scrollLeft || x+target.clientWidth>strip.scrollLeft+strip.clientWidth)
    strip.scrollLeft=x-(strip.clientWidth-target.clientWidth)/2;
}
function show(id=''){
  const n=photos.find(x=>x.id===id)||photos.at(-1);
  pinned=id===n?.id?id:'';
  const output=filmMode==='outputs',latest=job.processes?.at(-1);
  $('inspect').hidden=!output||!latest;
  $('inspect').onclick=output&&latest?()=>inspect(n?.id||latest.id):null;
  $('noPic').hidden=!!n;
  $('noPic').textContent=output?(latest?t('暂无输出图，可查看调用详情'):t('等待逐次记录')):t('等待第一张总览图');
  $('picture').hidden=$('expand').hidden=$('last').hidden=!n;
  $('caption').textContent=$('caption').title=n?.name||(output?t('逐次输出'):t('总览预览'));
  const pic=$('mainPic');
  if(!n){
    pic.removeAttribute('src');pic.alt='';
    $('picture').onclick=$('expand').onclick=null;
    return;
  }
  if(pic.getAttribute('src')!==n.src||pic.naturalWidth===0&&pic.complete){
    pic.alt=n.name;
    pic.src=n.src;
  }
  $('expand').onclick=$('picture').onclick=()=>preview(n.id);
  $('last').setAttribute('aria-pressed',String(!pinned));
  for(const btn of $('strip').children)btn.setAttribute('aria-pressed',String(btn.dataset.node===n.id));
  reveal();
}
$('last').onclick=()=>show();
$('strip').addEventListener('wheel',e=>{
  if(e.deltaX||e.ctrlKey||!e.deltaY)return;
  const old=$('strip').scrollLeft;
  $('strip').scrollLeft+=e.deltaY;
  if(old!==$('strip').scrollLeft)e.preventDefault();
},{passive:false});
$('mainPic').onerror=()=>{
  if(!job||!$('mainPic').hasAttribute('src'))return;
  $('noPic').hidden=false;
  $('noPic').textContent=t('图片加载失败，请点击右上角重新同步');
};
function film(mode){
  const f=$('strip');
  const calls=[...callById.values()],latest=calls.at(-1),outputs=calls.filter(p=>p.src);
  const available=!!(calls.length||job.bridge);
  const initial=available&&(!job.nodes.length||isCaptured(latest)&&job.status==='running');
  let next=mode||filmMode||(initial?'outputs':'overview');
  if(next==='overview'&&!job.nodes.length&&available)next='outputs';
  if(next==='outputs'&&!calls.length&&job.nodes.length&&!mode)next='overview';
  if(next!==filmMode){
    filmMode=next;pinned='';f.replaceChildren();f.scrollLeft=0;
  }
  const deep=filmMode==='outputs';
  $('overview').setAttribute('aria-pressed',String(!deep));
  $('outputs').setAttribute('aria-pressed',String(deep));
  $('overview').disabled=!job.nodes.length&&deep;
  $('outputs').disabled=!calls.length&&!deep;
  $('filmSource').textContent=sourceSummary(calls);
  $('nImages').textContent=job.nodes.length;
  $('nOutputs').textContent=calls.length;
  $('outputs').title=calls.length+t(' 条调用记录，')+outputs.length+t(' 张输出预览');
  $('latestCall').hidden=!latest;
  $('latestCall').onclick=latest?()=>inspect(latest.id):null;
  if(latest){
    const summary=sourceOf(latest)+' · '+serial(latest.index)+' '+latest.process+(latest.status==='error'?t(' · 失败'):latest.src?'':t(' · 无预览'));
    $('latestCall').title=$('latestCall').firstElementChild.textContent=summary;
  }
  photos=deep?outputs.map(p=>({...p,name:sourceOf(p)+' · '+outputName(p)})):job.nodes;
  for(const n of photos.slice(f.children.length)){
    const b=make('button',''),img=new Image();
    img.alt='';img.loading='lazy';img.src=n.src;
    b.append(img,make('span',deep?outputName(n):n.name));b.title=n.name;b.dataset.node=n.id;b.onclick=()=>show(n.id);
    f.append(b);
  }
  show(pinned);
}
$('overview').onclick=()=>film('overview');
$('outputs').onclick=()=>film('outputs');
function timeline(){
  const log=$('events'),filter=$('eventFilter').value;
  const events=job.events.filter(e=>filter==='all'||(filter==='calls')===(e.kind==='process'||e.kind==='bridge'));
  if(reverse)events.reverse();
  const y=log.scrollTop,old=log.scrollHeight;
  const list=events.map(e=>{
    const row=make(e.node||e.pair||e.process?'button':'div','');
    row.className='entry '+e.kind;
    const p=callById.get(e.process);
    const label=p?sourceOf(p)+' · '+serial(p.index):t('逐次记录');
    const head=make('span',({image:t('总览图 · AI 整理'),compare:t('对比'),process:label,bridge:t('PI 采集连接'),step:e.phase,start:t('开始'),finish:t('完成'),fail:t('暂停')})[e.kind]||t('记录'));
    head.append(make('time',time(e.at)));
    row.append(head,make('span',e.kind==='bridge'||e.kind==='process'?note(e.message):e.message));
    if(e.node||e.pair||e.process){
      row.lastChild.insertAdjacentHTML('beforeend',svg('next'));
      row.onclick=()=>{
        if(e.process)inspect(e.process);
        else if(e.node){if(filmMode!=='overview')film('overview');show(e.node);}
        else{
          if(location.hash!=='#compare')history.pushState(null,'','#compare');
          navigate('compare'); compare.select(e.pair);
        }
      };
    }
    return row;
  });
  log.replaceChildren(...(list.length?list:[make('p',t('暂无相应记录'))]));
  if(reverse && y>1)log.scrollTop=y+log.scrollHeight-old;
  if(!reverse&&old-y-log.clientHeight<5)log.scrollTop=log.scrollHeight;
}
$('eventFilter').onchange=()=>{timeline();$('events').scrollTop=0};
$('sort').onclick=()=>{
  reverse=!reverse;
  $('sort').textContent=reverse?t('最新在前'):t('最早在前');
  $('events').scrollTop=0;
  timeline();$('events').scrollTop=0;
};
function clearTask(){
  clearTimeout(bridgeTimer);
  $('bridge').hidden=$('inspect').hidden=$('latestCall').hidden=true;
  $('eventFilter').value='all';
  $('inspect').onclick=$('latestCall').onclick=null;
  $('latestCall').firstElementChild.textContent='';
  $('detailed').setAttribute('aria-pressed','false');
  $('general').setAttribute('aria-pressed','true');
  photos=[];callById.clear();filmMode='';
  $('zoom').close();
  graph?.destroy();compare?.destroy();graph=compare=null;
  $('strip').replaceChildren();$('events').replaceChildren();
  $('mainPic').removeAttribute('src');$('big').removeAttribute('src');
  for(const id of ['mainPic','big'])$(id).alt='';
  for(const id of ['phase','caption','zoomName','updated','pct','state','piState','piActivity','piSync'])$(id).textContent='';
  for(const id of ['caption','latestCall','piActivity','project'])$(id).title='';
  $('picture').onclick=$('expand').onclick=null;
  pinned='';job=null;
}
function render(data){
  version=data.version;
  // Local comparison and file import also work before the first recording.
  const standalone=local&&!data.job;
  const current=standalone?{id:'@local',name:t('本机工作台'),nodes:[],processes:[],events:[],pairs:[]}:data.job;
  const changed=current?.id!==job?.id;
  document.querySelector('.headline').hidden=standalone;
  $('nav').querySelector('[data-tab="console"]').hidden=standalone;
  if(standalone){
    if(changed)clearTask();
    job=current;$('bridge').hidden=$('empty').hidden=true;
    $('app').hidden=$('nav').hidden=false;
    if(!['#graph','#compare'].includes(location.hash))history.replaceState(null,'','#compare');
    if(changed)route();
    return;
  }
  $('empty').hidden=!!current;
  $('app').hidden=!current;
  $('nav').hidden=!current;
  if(changed)clearTask();
  if(!current)return;
  const menu=$('project');
  if(menu.options.length!==data.jobs.length||data.jobs.some((j,i)=>menu.options[i].value!==j.id||menu.options[i].textContent!==j.name))
    menu.replaceChildren(...data.jobs.map(j=>new Option(j.name,j.id)));
  menu.value=current.id;
  menu.title=current.name;
  // Bridge heartbeats may advance rev without appending content. Keep the
  // reader's scroll position, selected node and open menus intact.
  const unchanged=job&&job.codeRevision===current.codeRevision&&job.updated===current.updated&&job.events.length===current.events.length&&
    job.nodes.length===current.nodes.length&&job.processes?.length===current.processes?.length&&
    job.status===current.status&&job.phase===current.phase&&job.percent===current.percent&&!!job.bridge===!!current.bridge;
  job=current;
  bridgeStatus();
  if(unchanged)return;
  callById=new Map((job.processes||[]).map((p,index)=>[p.id,{...p,index}]));
  $('state').dataset.status=job.status;
  $('state').textContent=({done:t('已完成'),running:t('处理中'),error:t('已暂停')})[job.status];
  $('updated').textContent=t('更新于 ')+dateTime(job.updated);
  $('phase').textContent=t('AI 阶段 · ')+note(job.phase);
  $('pct').textContent=job.percent+'%';
  document.querySelector('progress').value=job.percent;
  film();timeline();route();
}
function connection(text,ok=false){
  $('connected').textContent=text;
  $('connected').classList.toggle('online',ok);
}
function warn(text=''){
  $('warn').textContent=text;
  $('warn').hidden=!text;
}
function lock(message=''){
  clearTimeout(timer);call?.abort();authed=false;
  version=undefined;chosen=new URLSearchParams(location.search).get('job')||'';
  $('app').hidden=$('empty').hidden=$('nav').hidden=$('logout').hidden=true;
  $('gate').hidden=false;
  $('project').replaceChildren();clearTask();
  $('loginError').textContent=message;
  connection(t('未配对'));warn();
}
async function sync(force=false){
  clearTimeout(timer);call?.abort();
  const ctrl=call=new AbortController();
  const params=new URLSearchParams();
  if(chosen)params.set('job',chosen);
  if(version!=null&&!force)params.set('v',version);
  try{
    const r=await fetch('/api/state?'+params,{cache:'no-store',signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(12000)])});
    if(!local&&r.status===401)return lock(authed?t('配对已过期，请重新连接'):'');
    if(r.status===404&&chosen){chosen='';return sync(true)}
    if(!r.ok)throw Error();
    const data=r.status===204?null:await r.json();
    if(ctrl.signal.aborted)return;
    authed=true;
    $('gate').hidden=true;$('logout').hidden=local;
    connection(local?t('本机已连接'):t('网页已连接'),true);warn();
    if(data)render(data);
    if(force)for(const img of $('app').querySelectorAll('img[src]'))if(img.complete&&!img.naturalWidth)img.src=img.src;
  }catch{
    if(ctrl.signal.aborted)return;
    connection(local?t('本机重连中'):t('网页重连中'));
    warn(local?t('本机服务暂时无法连接，正在重试。请双击桌面上的「打开 PI Moniter」。'):t('暂时无法同步，正在重试'));
  }finally{
    if(!ctrl.signal.aborted)timer=setTimeout(()=>sync(),document.hidden?30000:!authed?5000:job?.status==='running'?2200:4500);
  }
}
$('project').onchange=()=>{chosen=$('project').value;history.replaceState(null,'','?job='+encodeURIComponent(chosen)+location.hash);sync(true)};
$('reload').onclick=()=>sync(true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&(local||authed)){bridgeStatus();sync()}});
$('nav').hidden=true;
const join=new URLSearchParams(location.hash.slice(1)).get('join');
if(local){
  document.title=t('PI Moniter · 本机工作台');
  connection(t('本机连接中'));
  if(join)history.replaceState(null,'',location.pathname+location.search);
  sync();
}else{
  const post=(path,body)=>fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  $('logout').onclick=async()=>{
    clearTimeout(timer);call?.abort();
    try{
      const r=await post('logout',{});
      if(!r.ok&&r.status!==401)throw Error();
      lock();
    }catch{warn(t('退出失败，请检查连接后重试'));timer=setTimeout(()=>sync(),5000)}
  };
  async function login(code){
    const b=$('signin').querySelector('button');
    b.disabled=true;
    try{
      const r=await post('login',{code:code.trim().toLowerCase().replace(/[\s-]/g,'')});
      if(!r.ok)return lock((await r.json()).error||t('配对失败，请重试'));
      await sync(true);
    }catch{lock(t('连接失败，请检查网络后重试'))}
    finally{b.disabled=false}
  }
  $('signin').onsubmit=e=>{e.preventDefault();login($('code').value);$('code').value=''};
  if(join){
    history.replaceState(null,'',location.pathname);
    login(join);
  }else sync();
}
