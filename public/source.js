import {t} from './i18n.js';
import {validCode} from './code-format.js';

// A file can only supply inert text. Never follow a URL read from an import.
export async function readSource(p,job,signal){
  if(!job){
    if(!validCode(p.code))throw Error(t('文件中的代码格式无效。'));
    return p.code;
  }
  if(location.hostname!=='127.0.0.1'||!/^[-\w]+$/.test(job)||!/^[-\w]+$/.test(p.id)||
     p.code!=='/api/code/'+job+'/'+p.id)throw Error(t('无效的本机源码地址。'));
  const res=await fetch(p.code,{cache:'no-store',redirect:'error',signal});
  if(!res.ok)throw Error(t('无法读取源码。'));
  const data=await res.json();
  if(!validCode(data))throw Error(t('本机源码格式无效。'));
  return data;
}

// Treat even authenticated local sources as untrusted text.
function el(tag,cls,text){
  const e=document.createElement(tag);
  e.className=cls;
  if(text!==undefined)e.textContent=text;
  return e;
}
function button(label,fn,cls=''){
  const b=el('button',cls,label);
  b.type='button';b.onclick=fn;
  return b;
}
function editor(text){
  const out=el('div','code-scroll'),nums=el('pre','code-nums'),pre=el('pre','code-text');
  nums.setAttribute('aria-hidden','true');
  const count=text.split(/\r\n?|\n/).length;
  nums.textContent=count<=50000?Array.from({length:count},(_,i)=>i+1).join('\n'):'';
  pre.tabIndex=0;
  if(text.length>100000)pre.textContent=text;
  else{
    const tokens=/\/\/[^\r\n]*|"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|\b(?:var|new|const|let|function|return|if|else|true|false|null|\d+(?:\.\d+)?)\b/g;
    let start=0;
    for(const {0:value,index} of text.matchAll(tokens)){
      pre.append(text.slice(start,index),el('span',value.startsWith('/')?'comment':
        /^["']/.test(value)?'str':/^\d|^(true|false|null)$/.test(value)?'literal':'keyword',value));
      start=index+value.length;
    }
    pre.append(text.slice(start));
  }
  out.append(nums,pre);
  return out;
}
async function copy(text,btn,box){
  try{
    await navigator.clipboard.writeText(text);
  }catch{
    const range=document.createRange(),selection=window.getSelection();
    range.selectNodeContents(box.querySelector('.code-text'));
    selection.removeAllRanges();selection.addRange(range);
    try{if(!document.execCommand('copy'))throw Error();}
    catch{btn.textContent=t('已选中，请按 Ctrl+C');return;}
    selection.removeAllRanges();
  }
  btn.textContent=t('已复制');
  setTimeout(()=>{btn.textContent=t('复制全部');},1800);
}
const origin={
  file:t('采集时的脚本文件，未核对历史版本'),
  matched:t('入口文件与工程记录的校验值一致'),
  different:t('当前入口文件与工程校验值不同，历史版本未确认'),
  provided:t('由脚本记录器提供的完整入口文件')
};
function render(box,p,body,large=false,initial){
  const keys=['script','instance'].filter(k=>typeof body[k]==='string'&&body[k].length);
  if(!keys.length)throw Error();
  const tabs=el('div','code-tabs'),note=el('div','code-note'),bar=el('div','code-bar');
  const recovered=body.instance?.startsWith('// [PJSR source extraction]');
  let key=initial||(recovered?'instance':keys[0]),area;
  const copyBtn=button(t('复制全部'),()=>copy(body[key],copyBtn,box),'copy-code');
  copyBtn.setAttribute('aria-live','polite');
  const show=k=>{
    key=k;
    const text=body[k];
    for(const [i,b] of [...tabs.children].entries())b.setAttribute('aria-pressed',String(keys[i]===k));
    const desc=recovered?(k==='script'?t('本次处理留存的入口脚本'):t('从运行脚本提取并核对的实例设置，未保存当时的 PI 导出文本')):
      k==='script'?origin[body.origin]||t('脚本文件'):
      p.process==='Script'&&!body.script?t('仅有调用实例，未找到脚本正文'):t('PixInsight 导出的实例代码');
    note.textContent=desc+' · '+text.trimEnd().split(/\r\n?|\n/).length+t(' 行');
    if(area)area.remove();
    area=editor(text);
    box.append(area);
    copyBtn.textContent=t('复制全部');
  };
  for(const k of keys)tabs.append(button(k==='script'?t('Script 全文'):t('Process 实例'),()=>show(k)));
  bar.append(tabs);
  if(!large)bar.append(button(t('展开'),()=>expand(p,body,key),'expand-code'));
  bar.append(copyBtn);
  box.replaceChildren(bar,note);
  show(key);
}
function expand(p,body,initial,entries){
  const d=el('dialog','code-dialog'),head=el('div','code-head'),box=el('div','code-content');
  if(entries){
    const list=el('select','code-select');
    list.setAttribute('aria-label',t('文件中的代码'));
    for(const [i,row] of entries.entries())
      list.add(new Option(row.id+' · '+(row.scriptName||row.process)+' · '+(row.output||row.target||''),String(i)));
    list.onchange=()=>{
      const entry=entries[list.selectedIndex];
      render(box,entry,entry.code,true);
    };
    head.append(list);
  }else head.append(el('strong','',p.process+'  ·  '+(p.target||p.output)));
  head.append(button(t('关闭'),()=>d.close()));
  d.setAttribute('aria-label',p.process+t(' 代码'));
  d.append(head,box);document.body.append(d);
  d.onclose=()=>d.remove();
  d.onclick=e=>{if(e.target===d)d.close();};
  render(box,p,body,true,initial);d.showModal();
}
export function showSources(entries){
  if(entries?.length)expand(entries[0],entries[0].code,undefined,entries);
}
export function sourcePanel(p,job){
  const box=el('section','code-content');
  if(!p.code){
    box.append(el('p','meta',p.process==='Script'?t('本次未保存脚本源码。'):t('本次未保存实例代码。')));
    return box;
  }
  async function load(){
    box.textContent=t('正在读取源码…');
    try{
      const data=await readSource(p,job);
      if(box.isConnected)render(box,p,data);
    }catch{box.replaceChildren(button(t('读取失败，点击重试'),load,'ref'));}
  }
  load();return box;
}
