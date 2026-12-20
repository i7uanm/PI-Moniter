const local=location.hostname==='127.0.0.1';
let lookup=null,until=0;
function catalog(){
  if(!lookup||Date.now()>=until){
    until=Date.now()+15000;
    lookup=fetch('/api/icons',{redirect:'error'}).then(r=>r.json()).then(a=>new Set(a)).catch(()=>new Set());
  }
  return lookup;
}
export const processName=p=>p.scriptName||p.process;
export function decorate(el,p){
  if(!local||!p?.process)return;
  const names=p.process==='Script'?[p.scriptIcon,p.scriptName].filter(Boolean).map(id=>'s-'+id.toLowerCase()):
    ['p-'+p.process.toLowerCase(),'s-'+p.process.toLowerCase()];
  const tag=names.join(' ');
  el.dataset.piIcon=tag;
  catalog().then(icons=>{
    if(el.dataset.piIcon!==tag)return;
    const id=names.find(k=>/^[ps]-[\w-]+$/.test(k)&&icons.has(k));
    if(!id)return;
    const img=new Image();
    img.alt='';img.className='pi-icon';img.draggable=false;
    img.onerror=()=>img.remove();
    img.src='/api/icons/'+id;
    el.prepend(img);
  });
}
