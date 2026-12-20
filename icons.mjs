// Resolve local icon identifiers only. Neither URLs nor filesystem paths from
// captures are used as file names. Prefer PCL's actual installed process icons.
import {readdir,readFile,lstat} from 'node:fs/promises';
import {join,extname,basename} from 'node:path';

const key=/^[a-z0-9_-]{1,96}$/i;
const cache=new Map();
async function catalog(conf){
  const previous=cache.get(conf.dir);
  if(previous?.until>Date.now())return previous.icons;
  const icons=new Map();
  async function scan(dir,type,depth=0){
    const files=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
    for(const f of files){
      const path=join(dir,f.name);
      if(f.isDirectory()&&depth<3){await scan(path,type,depth+1);continue;}
      if(!f.isFile()||!/\.(svg|png)$/i.test(f.name))continue;
      const id=basename(f.name,extname(f.name));
      if(key.test(id))icons.set(type+'-'+id.toLowerCase(),path);
    }
  }
  if(!conf.test&&process.platform==='win32'){
    const root=join(process.env.ProgramFiles,'PixInsight');
    await scan(join(root,'rsc','icons','core'),'p');
    await scan(join(root,'rsc','icons','module'),'p');
    if(icons.has('p-abe'))icons.set('p-automaticbackgroundextractor',icons.get('p-abe'));
    if(icons.has('p-ghs'))icons.set('p-generalizedhyperbolicstretch',icons.get('p-ghs'));
    await scan(join(root,'src','scripts'),'s');
    await scan(join(root,'rsc','icons','script'),'s');
  }
  if(!conf.test)await scan(join(conf.dir,'..','icons'),'p');
  cache.set(conf.dir,{icons,until:Date.now()+15000});
  return icons;
}
export async function iconResponse(path,conf){
  const icons=await catalog(conf);
  if(path==='/api/icons')return Response.json([...icons.keys()]);
  const id=path.slice('/api/icons/'.length);
  const file=icons.get(id);
  if(file&&key.test(id)){
    const stat=await lstat(file).catch(()=>null);
    if(stat?.isFile()&&stat.size<=1048576){
      const data=await readFile(file).catch(()=>null);
      if(data)return new Response(data,{headers:{
        'Content-Type':/\.png$/i.test(file)?'image/png':'image/svg+xml',
        'Cache-Control':'private, max-age=300',
        'Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'"
      }});
    }
  }
  return new Response(null,{status:404});
}
