import {validCode} from '../source.mjs';
import { cleanDetails,shortText } from '../pi.mjs';

export function check(ok){ if(!ok)throw Error('采集记录格式或顺序不符，未向前移动检查点。'); }
const natural=n=>Number.isSafeInteger(n)&&n>=0;
function id(v) {
  check(typeof v==='string'&&/^[a-z_][a-z0-9_]{0,79}$/i.test(v));
  return shortText(v,'PI 标识',80);
}
function iso(at){
  check(typeof at==='string' && /^\d{4}-\d\d-\d\dT.+Z$/.test(at)&&Number.isFinite(Date.parse(at)));
  return new Date(at).toISOString();
}
const fingerprint=v=>typeof v==='string'&&/^[0-9a-f]{8}$/.test(v);
function maskData(mask,tracks,currentOnly=false){
  if(!mask)return mask===null?null:undefined;
  const m={name:id(mask.name)};
  for(const k of ['enabled','inverted'])if(typeof mask[k]==='boolean')m[k]=mask[k];
  if(currentOnly){
    m.currentOnly=true;
    if(Array.isArray(mask.lineage)&&mask.lineage.length){
      const chain=mask.lineage.slice(-9).map(id).join(' → ');
      m.method=(mask.partial?'当前蒙版 · 部分历史　':'当前蒙版 · 可见历史　')+chain.slice(0,360);
    }
    // A name alone is insufficient (closed, renamed or re-created masks).
    const matches=Object.values(tracks).filter(t=>t.view===m.name&&!t.closed&&t.cursor===mask.index);
    const step=matches.length===1?matches[0].steps[mask.index]:null;
    if(step?.id&&fingerprint(mask.last)&&step.key===mask.last)m.ref=step.id;
  }
  return m;
}
export function emptyTimeline(){return {seq:0,tracks:{},calls:0};}

// Pure planning step. Only persist the returned cursor after *all* events
// have been acknowledged. Retrying the same page produces the same UIDs.
export function plan(previous,row,session,task,beat){
  check(row?.version===1&&row.ok===true&&natural(row.seq)&&row.seq===previous.seq+1&&
    natural(row.track)&&row.track>0&&Array.isArray(row.steps)&&row.steps.length<=64);
  const state=structuredClone(previous),view=id(row.viewId),events=[],at=iso(row.capturedAt);
  const first=!state.tracks[row.track];
  const t=state.tracks[row.track]??={view,cursor:0,steps:{}};
  check(!t.closed);
  const prefix='b'+session+'_'+row.seq+'_';
  const note=message=>events.push({task,at,uid:prefix+'e'+events.length,kind:'bridge',state:beat.state,
    source:beat.source,instance:beat.instance,view,message:shortText(message,'message',400)});
  if(t.view!==view){note(t.view+' 更名为 '+view);t.view=view;}
  state.seq=row.seq;state.view=view;
  if(row.closed){
    t.closed=true;note(view+' 已关闭');
    return {state,events};
  }
  const end=row.nextFrom;
  check(natural(row.historyIndex)&&natural(end)&&end<=row.historyIndex&&
    (row.hasMore===true)===(end<row.historyIndex)&&Array.isArray(row.historyKeys)&&
    row.historyKeys.length===row.historyIndex&&row.historyKeys.every(fingerprint));
  if(first){
    check(row.baseline===true||row.reason==='created');
    if(row.baseline){
      check(!row.steps.length&&end===row.historyIndex);
      for(let i=1;i<=end;i++)t.steps[i]={key:row.historyKeys[i-1]};
      t.cursor=end;
    }
    t.initial=row.createdBy?id(row.createdBy):'';
    note(view+(row.baseline?' 已绑定，历史基线 '+end:' 为新视图')+(t.initial?'，初始历史末项 '+t.initial:''));
  } else check(!row.baseline);
  const old=t.cursor;
  if(!row.baseline) {
    check(natural(row.from)&&row.steps.length===Math.max(0,end-row.from)&&
      row.steps.every((s,i)=>s.index===row.from+i+1));
    if(end<row.from)check(end===row.historyIndex);
    if(!row.replaced)for(let i=1;i<=Math.min(old,end);i++)check(t.steps[i]?.key===row.historyKeys[i-1]);
  }
  if(!row.replaced&&!row.baseline) check(row.from===old);
  if(row.replaced){check(row.from===0);note(view+' 历史分支已变更，核对共同步骤');}
  else if(end<old)note(view+' 撤销，历史位置 '+old+' → '+end);
  let branch=false,reused=0;
  function append(s,index,parent,child,output){
    const process=id(s.process),uid=prefix+'p'+events.length;
    const details=cleanDetails(s.details||{});
    const params=JSON.stringify(details);
    const p={task,at:s.at?iso(s.at):at,uid,kind:'process',id:uid,source:beat.source,process,
      action:child?'ProcessContainer · 子项':'View.processing',target:view,output:view,historyIndex:index,
      inputs:parent?[parent]:[],status:'done',params:params==='{}'?'未取得可公开的参数':params.length>360?params.slice(0,358)+'…':params};
    if(params!=='{}')p.details=details;
    if(s.code!==undefined){check(validCode(s.code));p.code=s.code;}
    if(natural(s.durationMs))p.durationMs=s.durationMs;
    const notes=[];
    if(!parent)notes.push('输入位于采集基线或未记录'+(t.initial?'，初始历史末项 '+t.initial:''));
    if(!s.at)notes.push('时间为采集时刻');
    if(child)notes.push('容器可见子项，执行状态以 PI 历史为准');
    if(!output)notes.push('未保存独立画面');
    if(row.warnings?.includes('parameter_omitted')||row.warnings?.includes('parameter_limit'))notes.push('本页有参数被省略');
    if(notes.length)p.message=notes.join('。');
    if(s.mask!==undefined){
      p.mask=maskData(s.mask,state.tracks);
      if(output&&p.mask&&p.mask.name===row.currentMask?.name){
        const snap=maskData(row.currentMask,state.tracks,true);
        p.mask.previewCurrent=true;
        if(snap.ref)p.mask.ref=snap.ref;
        if(snap.method)p.mask.method=snap.method;
      }
    }
    else if(output&&row.currentMask)p.mask=maskData(row.currentMask,state.tracks,true);
    events.push(p);state.calls++;
    return uid;
  }
  function expand(s,index,parent,child,output,depth=0){
    check(depth<=3&&events.length<500);
    if(s.children?.length){
      check(s.process==='ProcessContainer'&&Array.isArray(s.children)&&s.children.length<=24);
      for(const c of s.children){
        if(c.enabled===false){note(view+' 容器停用项 '+id(c.process));continue;}
        parent=expand(c,index,parent,true,false,depth+1);
      }
    }
    return append(s,index,parent,child,output);
  }
  for(const s of row.steps){
    const i=s.index;
    check(natural(i)&&i>0&&fingerprint(s.fingerprint)&&row.historyKeys[i-1]===s.fingerprint);
    if(t.steps[i]?.key===s.fingerprint){
      if(i>old)reused++;
      continue;
    }
    if(t.steps[i]){
      branch=true;
      for(const n of Object.keys(t.steps))if(+n>=i)delete t.steps[n];
    }
    const parent=t.steps[i-1]?.id;
    const node=expand(s,i,parent,false,i===row.historyIndex);
    t.steps[i]={key:s.fingerprint,id:node};
  }
  if(branch&&!row.replaced)note(view+' 从原历史创建新分支');
  if(reused)note(view+' 重做 '+reused+' 步，沿用已记录历史');
  if(!first&&row.reason==='mask'&&!row.steps.length)
    note(view+(row.currentMask?' 当前蒙版 '+id(row.currentMask.name):row.currentMask===null?' 已解除蒙版':' 蒙版状态已更新'));
  t.cursor=end;
  const tail=events.findLast(e=>e.kind==='process'&&e.historyIndex===row.historyIndex);
  return {state,events,tail};
}
