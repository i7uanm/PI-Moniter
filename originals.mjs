// Read only the pixel attachment of a locally registered XISF. The browser
// supplies job and node IDs, never a file name, byte offset, or display code.
import {open,readFile,mkdir,readdir,rename,writeFile} from 'node:fs/promises';
import {join,extname,dirname,basename,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';

const id=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const filename=(conf,task)=>join(conf.dir,'originals',task+'.json');
const valid=(condition)=>{if(!condition)throw Error('原图不可读或格式不受支持');};
const fail=(status)=>Response.json({error:'原图不可用，请确认文件仍在原位置。'},{status});
async function manifest(conf,task){
  valid(id.test(task));
  try{
    const json=JSON.parse((await readFile(filename(conf,task),'utf8')).replace(/^\uFEFF/,''));
    valid(json.version===1&&json.images&&typeof json.images==='object');
    return json;
  }catch(e){if(e.code==='ENOENT')return {version:1,images:{}};throw e;}
}
async function exact(handle,buffer,offset,length,pos){
  let done=0;
  while(done<length){
    const {bytesRead}=await handle.read(buffer,offset+done,length-done,pos+done);
    valid(bytesRead>0);done+=bytesRead;
  }
}
async function inspect(entry,fn){
  valid(entry&&isAbsolute(entry.file)&&!/^[\\/]{2}/.test(entry.file)&&extname(entry.file).toLowerCase()==='.xisf');
  const f=await open(entry.file,'r');
  try{
    const st=await f.stat();
    valid(st.isFile());
    const head=Buffer.alloc(16);
    await exact(f,head,0,16,0);
    valid(head.toString('ascii',0,8)==='XISF0100');
    const len=head.readUInt32LE(8);
    valid(len>=32&&len<=16777216&&len+16<=st.size);
    const xml=Buffer.alloc(Math.min(len,65536));
    await exact(f,xml,0,xml.length,16);
    const tag=/<Image\s+([^>]+)>/.exec(xml.toString('utf8').replace(/<!--[\s\S]*?-->/g,''))?.[1];
    valid(tag);
    const a=Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)].map(m=>[m[1],m[2]]));
    const [width,height,channels]=String(a.geometry).split(':').map(Number);
    const [kind,start,length]=String(a.location).split(':'),offset=Number(start);
    valid(kind==='attachment'&&Number.isSafeInteger(offset)&&offset>=len+16&&
      [width,height].every(n=>Number.isInteger(n)&&n>0&&n<=32767)&&width*height<=200000000&&
      [1,3].includes(channels)&&+length===width*height*channels*4&&offset+(+length)<=st.size&&
      a.sampleFormat==='Float32'&&!a.compression&&(!a.byteOrder||a.byteOrder==='little')&&
      (!a.pixelStorage||a.pixelStorage==='planar')&&['RGB','Gray'].includes(a.colorSpace));
    const version=st.size+'-'+Math.round(st.mtimeMs);
    const rows=Math.max(1,Math.min(512,Math.floor(16777216/(width*channels*4))));
    const info={width,height,channels,version,rows};
    if(entry.display){
      valid(Array.isArray(entry.display)&&entry.display.length===channels&&entry.display.every(pair=>
        Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite)&&pair[1]>0));
      info.display=entry.display;
    }
    return await fn(info,f,offset);
  }finally{await f.close();}
}
export async function originals(conf,url){
  const match=/^\/api\/originals\/([\w-]+)(?:\/([\w-]+))?$/.exec(url.pathname);
  if(!match||!id.test(match[1])||match[2]&&!id.test(match[2]))return fail(404);
  const [,task,node]=match;
  try{
    const {images,input}=await manifest(conf,task);
    if(!node){
      const items=Object.create(null),known=new Map();
      for(const [key,entry] of Object.entries(images)){
        if(!id.test(key))continue;
        try{
          const tag=JSON.stringify(entry);
          if(!known.has(tag))known.set(tag,await inspect(entry,info=>info));
          items[key]=known.get(tag);
        }catch{items[key]={unavailable:true};}
      }
      return Response.json({images:items,input:items[input]?input:undefined});
    }
    if(!Object.hasOwn(images,node))return fail(404);
    return await inspect(images[node],async(info,f,offset)=>{
      const {width,height,channels,version,rows}=info;
      if(!url.searchParams.has('row'))return fail(409);
      const y=Number(url.searchParams.get('row'));
      if(!Number.isInteger(y)||y<0||y>=height||y%rows||version!==url.searchParams.get('v'))return fail(409);
      const size=Math.min(rows,height-y)*width*4;
      const bytes=Buffer.allocUnsafe(size*channels);
      for(let c=0;c<channels;c++)await exact(f,bytes,c*size,size,offset+(c*height+y)*width*4);
      return {status:200,headers:new Headers({'Content-Type':'application/octet-stream','Cache-Control':'no-store'}),bytes};
    });
  }catch{return fail(404);}
}

export function isFinal(item){
  return item.kind==='image'&&(/^v[1-9]\d*\s+final\b/i.test(item.name)||/(?:^|[_-])final$/i.test(item.id)||/^final\b/i.test(item.name));
}

// Only pair a final with an exact, unambiguous sibling of the submitted preview.
export async function registerFinal(conf,item,preview){
  if(!conf.local||!isFinal(item)||!id.test(item.task)||!id.test(item.id)||!preview)return;
  const version=/^v([1-9]\d*)\s+final\b/i.exec(item.name)?.[1];

  const stem=basename(preview,extname(preview)).toLowerCase();
  const list=await readdir(dirname(preview));
  const stems=[stem,stem.replace(/[_-]?(?:web|preview|thumb)$/,''),item.id.toLowerCase()];
  let found;
  for(const s of stems){
    const matches=list.filter(n=>n.toLowerCase()===s+'.xisf');
    if(matches.length>1)return;
    if(matches.length===1){found=matches[0];break;}
  }
  if(!found&&version){
    const candidates=list.filter(n=>new RegExp('(?:^|[_-])v'+version+'[_-]final\\.xisf$','i').test(n));
    if(candidates.length===1)found=candidates[0];
  }
  if(!found)return;
  const entry={file:join(dirname(preview),found)};
  await inspect(entry,()=>true);
  const data=await manifest(conf,item.task);
  if(Object.hasOwn(data.images,item.id))return;
  data.images[item.id]=entry;
  const file=filename(conf,item.task),tmp=file+'.'+randomUUID()+'.tmp';
  await mkdir(dirname(file),{recursive:true,mode:0o700});
  await writeFile(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});
  await rename(tmp,file);
}
