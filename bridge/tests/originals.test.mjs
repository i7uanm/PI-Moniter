import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {originals,registerFinal} from '../../originals.mjs';
import {displayStrip,originalPairs} from '../../public/original-reader.js';

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'pimon-originals-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const conf={dir,local:true};
  await mkdir(join(dir,'originals'));
  const index=data=>writeFile(join(dir,'originals','job.json'),JSON.stringify({version:1,...data}));
  async function image(name,attr=''){
    const data=Buffer.alloc(512+3*513*4);
    const tag='<xisf><Image geometry="1:513:3" colorSpace="RGB" sampleFormat="Float32" location="attachment:512:6156" '+attr+'/></xisf>';
    data.write('XISF0100');data.writeUInt32LE(tag.length,8);data.write(tag,16);
    for(let i=0;i<513*3;i++)data.writeFloatLE(i/2048,512+i*4);
    const file=join(dir,name+'.xisf');
    await writeFile(file,data);return {file};
  }
  const query=path=>originals(conf,new URL('http://127.0.0.1/api/originals/job'+path));
  const catalog=async()=> (await query('')).json();
  return {conf,index,image,query,catalog};
}

test('catalog exposes no files and returns exact RGB planes including last short strip',async t=>{
  const {index,image,query,catalog}=await setup(t);
  const base=await image('sensitive');
  await index({input:'base',images:{base}});
  const data=await catalog();
  const {rows,version}=data.images.base;
  assert.equal(rows,512);
  assert.equal(data.input,'base');
  assert.equal(JSON.stringify(data).includes('sensitive'),false);
  const a=await query('/base?row=0&v='+version);
  assert.equal(a.bytes.length,512*3*4);
  assert.equal(a.bytes.readFloatLE(512*4),513/2048);
  const z=await query('/base?row=512&v='+version);
  assert.equal(z.bytes.length,12);
  assert.deepEqual([0,1,2].map(i=>z.bytes.readFloatLE(i*4)),[512,1025,1538].map(n=>n/2048));
  for(const bad of ['row=1&v='+version,'row=512&v=old','v='+version,'row=1024&v='+version])
    assert.equal((await query('/base?'+bad)).status,409);
  assert.equal((await query('/unknown?row=0&v='+version)).status,404);
});

test('missing or incompatible images cannot supply misleading pixels',async t=>{
  const {index,image,query,catalog}=await setup(t);
  const compressed=await image('bad','compression="zlib:6156"');
  const color=await image('mixed','pixelStorage="normal"');
  const missing={file:join(tmpdir(),'pimon-not-a-file.xisf')};
  await index({images:{compressed,color,missing}});
  assert.deepEqual(Object.values((await catalog()).images),Array(3).fill({unavailable:true}));
  assert.equal((await query('/compressed?row=0&v=xyz')).status,404);
});

test('local final preview automatically binds its exact XISF, skips ambiguous and remote sources',async t=>{
  const {conf,image,catalog}=await setup(t);
  await image('test_v4_final');await image('other_v4_final');
  const item={task:'job',kind:'image',id:'v4_final',name:'v4 final · test'};
  const preview=join(conf.dir,'test_v4_final_web.jpg');
  await registerFinal({...conf,local:false},item,preview);
  await registerFinal(conf,item,join(conf.dir,'unclear.jpg'));
  await registerFinal(conf,{...item,id:'test',name:'test'},preview);
  assert.deepEqual((await catalog()).images,{});
  await registerFinal(conf,item,preview);
  assert.equal((await catalog()).images.v4_final.width,1);
  assert.equal((await catalog()).images.v4_final.height,513);
});

test('display conversion preserves pixel order, applies only specified curves and handles grayscale',()=>{
  assert.deepEqual([...displayStrip(new Float32Array([0.5,1.1,0,0.25,-1,0.75]),2,3)],
    [128,0,0,255,255,64,191,255]);
  assert.deepEqual([...displayStrip(new Float32Array([0.5,0.125]),2,1,[[0.25,0.25]])],
    [128,128,128,255,0,0,0,255]);
  assert.throws(()=>displayStrip(new Float32Array([1]),1,3));
});

test('input and latest final take precedence without removing recorded comparisons',()=>{
  const nodes=new Map([['base','原始 RGB'],['final','v1 final'],['f2','v2 final'],['v4_final','v4 final · Sample RGB'],
    ['v4_core','v4 · 核心']].map(([id,name])=>[id,{id,name:'总览 · '+name,original:{width:6248}}]));
  const pairs=[{id:'field',a:'base',b:'final'},{id:'v4_full',a:'f2',b:'v4_final'}];
  assert.deepEqual(originalPairs(nodes,pairs,'base').map(p=>p.id),['original-v4_final','original-f2','field','v4_full']);
  assert.equal(originalPairs(nodes,pairs)[0].id,'v4_full');
  assert.deepEqual(originalPairs(new Map(),pairs),pairs);
});
