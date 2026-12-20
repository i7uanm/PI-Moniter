import {t} from './i18n.js';
// PI snapshots stay in this tab. Only request pixels on an explicit read.
export function setupViews(root, current, commit, life) {
  const button=root.querySelector('[data-act="views"]');
  button.hidden=location.hostname!=='127.0.0.1';
  if(button.hidden)return;
  const dialog=document.createElement('dialog');
  dialog.className='pic-views';
  dialog.setAttribute('aria-label',t('PI 全尺寸图窗'));
  dialog.innerHTML=`
    <header><h2>${t("PI 全尺寸图窗")}</h2><button type="button" class="close" aria-label="${t("关闭")}">×</button></header>
    <div class="pi-instance"><label>${t("PI 实例 ")}<input type="number" min="1" max="256" value="1" required></label>
      <button class="scan">${t("刷新列表")}</button></div>
    <div class="pi-choices"></div>
    <p class="pi-msg" role="status"></p>
    <footer><span>${t("读取原尺寸显示快照，图窗无需保存。")}<br>${t("不修改原图或历史。图像变化后请重新读取。")}</span><button class="read">${t("读取并对比")}</button></footer>`;
  root.append(dialog);
  const get=s=>dialog.querySelector(s);
  const slot=get('input'),msg=get('.pi-msg'),read=get('.read'),scan=get('.scan');
  const rows=['A','B'].map(letter=>{
    const row=document.createElement('div');
    row.innerHTML='<strong>'+letter+t('</strong><select aria-label="PI 图窗 ')+letter+t('"></select><label><input type="checkbox" checked> 视图 STF</label>');
    get('.pi-choices').append(row);
    return {letter,picker:row.querySelector('select'),stf:row.querySelector('input')};
  });
  let catalog=[],busy=false,epoch=0;
  function status(text,error=false){msg.textContent=text;msg.classList.toggle('error',error);}
  function lock(state){
    busy=state;
    scan.disabled=slot.disabled=state;
    for(const r of rows){
      r.picker.disabled=state||!catalog.length;
      r.stf.disabled=state||!r.picker.value;
    }
    read.disabled=state||!rows.some(r=>r.picker.value);
  }
  async function request(args){
    const r=await fetch('/api/views?'+new URLSearchParams(args),{method:'POST',headers:{'X-PI-Moniter':'views'},
      cache:'no-store',redirect:'error',signal:life.signal});
    if(!r.ok)throw Error(t((await r.json().catch(()=>null))?.error)||t('请确认本机 PI Moniter 服务已更新。'));
    return r;
  }
  function reset(){
    catalog=[];
    for(const [i,r] of rows.entries()){
      const prev=current()[i];
      r.picker.replaceChildren(new Option(prev?t('保留当前 ')+r.letter+' · '+prev.name:t('选择 PI 图窗'),''));
    }
    lock(false);
  }
  async function list(){
    if(busy||!slot.reportValidity())return;
    const version=++epoch;
    const existing=rows.map(r=>catalog.find(v=>v.ref===r.picker.value)?.id);
    reset();lock(true);status(t('正在连接 PI 实例 ')+slot.value+'…');
    try{
      const data=await (await request({slot:slot.value})).json();
      if(version!==epoch)return;
      catalog=data.views;
      for(const [i,r] of rows.entries()){
        const prev=current()[i];
        for(const v of catalog){
          const name=v.id+' · '+v.width+' × '+v.height+(v.fresh?t(' · 未保存'):v.modified?t(' · 有修改'):t(' · 已保存'));
          r.picker.add(new Option(name,v.ref));
        }
        const match=catalog.find(v=>v.id===(existing[i]||prev?.viewId));
        r.picker.value=(match||catalog[i])?.ref||'';
        if(prev?.viewId)r.stf.checked=prev.stf;
      }
      status(catalog.length?t('找到 ')+catalog.length+t(' 张图。可分别选择 A、B，或保留其中一侧。'):t('此实例没有打开的图窗。'));
    }catch(e){if(version===epoch)status(e.message,true);}
    finally{if(version===epoch)lock(false);}
  }
  button.onclick=()=>{
    const prev=current().find(v=>v?.slot);
    slot.value=prev?.slot||button.dataset.instance||slot.value||'1';
    reset();dialog.showModal();list();
  };
  slot.oninput=()=>{reset();status(t('点击刷新列表连接此实例。'));};
  scan.onclick=list;
  for(const r of rows)r.picker.onchange=()=>lock(false);
  get('.close').onclick=()=>dialog.close();
  dialog.onclose=()=>{++epoch;reset();};
  read.onclick=async()=>{
    if(busy)return;
    const version=++epoch,results=[];
    lock(true);
    try{
      for(const r of rows){
        const v=catalog.find(v=>v.ref===r.picker.value);
        if(!v){results.push(null);continue;}
        status(t('正在读取 ')+r.letter+' · '+v.id+' · '+v.width+' × '+v.height+'…');
        const stf=r.stf.checked;
        const blob=await (await request({view:v.ref,stf:stf?'1':'0'})).blob();
        if(version!==epoch||life.signal.aborted)return;
        const src=URL.createObjectURL(blob);
        const node={id:src,src,viewId:v.id,slot:+slot.value,stf,
          name:'PI '+slot.value+' · '+v.id+' · '+v.width+' × '+v.height+(stf?' · STF':t(' · 原始'))};
        results.push(node);
        const img=new Image();img.src=src;await img.decode();
        if(img.naturalWidth!==v.width||img.naturalHeight!==v.height)throw Error(t('未取得完整尺寸，请刷新列表。'));
        if(version!==epoch||life.signal.aborted)return;
      }
      commit(results.slice());results.length=0;
      button.dataset.instance=slot.value;dialog.close();
    }catch(e){if(version===epoch)status(e.message,true);}
    finally{
      for(const v of results)if(v)URL.revokeObjectURL(v.src);
      if(version===epoch)lock(false);
    }
  };
}
