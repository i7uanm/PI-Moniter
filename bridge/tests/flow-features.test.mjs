import test from 'node:test';
import assert from 'node:assert/strict';
import {orderedLayers,compactGrid} from '../../public/arrange.js';
import {parseFlow} from '../../public/graphfile.js';
import {createViews} from '../views.mjs';
import {readFile,writeFile,mkdtemp,readdir,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';

const sample=()=>({format:'pi-moniter-flow',version:1,name:'Test',star:'b',nodes:[
  {id:'a',x:1,y:10,name:'A',parents:[]},
  {id:'b',x:42,y:-5,name:'B',parents:[{id:'a',op:'Merge',mask:true}],process:'PixelMath',params:'summary'}
]});
test('flow files reconstruct positions and dependencies, excluding active content',()=>{
  const data=sample();
  Object.assign(data.nodes[0],{src:'https://example.invalid/a',code:'ignore',details:'ignore'});
  const graph=parseFlow(data);
  assert.equal(graph.star,'b');
  assert.deepEqual(graph.initial.nodes,[['a',{x:1,y:10}],['b',{x:42,y:-5}]]);
  assert.equal(graph.nodes[1].parents[0].op,'Merge');
  assert.equal(graph.nodes[1].parents[0].mask,true);
  for(const field of ['src','code','details'])assert.ok(!(field in graph.nodes[0]));
  for(const bad of [{id:'b'},{x:Infinity},{parents:[{id:'b'}]},{parents:[{id:'unknown'}]},{thumbnail:'https://example.invalid/a'}]){
    const file=sample();Object.assign(file.nodes[0],bad);assert.throws(()=>parseFlow(file));
  }
});
test('both layouts produce distinct positions, ordered layers have no back edges',()=>{
  const rows=Array.from({length:51},(_,i)=>({id:i,depth:Math.floor(i/3),outgoing:[],incoming:[]}));
  const layers=[];
  for(const r of rows){
    (layers[r.depth]??=[]).push(r);
    if(r.depth){const a=rows[r.id-3],edge={a,b:r};a.outgoing.push(edge);r.incoming.push(edge);}
  }
  const graph={rows,layers},compact=new Map(),order=new Map();
  const cols=compactGrid(graph,864,670,compact,238,184,410,282);
  assert.ok(cols>=6&&cols<=9);
  orderedLayers(graph,order,410,282);
  for(const layout of [order,compact]){
    assert.equal(new Set([...layout.values()].map(({x,y})=>x+','+y)).size,rows.length);
  }
  for(const r of rows)for(const {a} of r.incoming)assert.ok(order.get(a.id).x<order.get(r.id).x);
});

test('the local view selector uses confirmed dimensions and only issues known reads',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pi-test-views-'));
  t.after(()=>rmdir(dir));
  const base=new URL('http://127.0.0.1:19840');
  const req={method:'POST',headers:{origin:base.origin,'content-length':'0','x-pi-moniter':'views'}};
  const item={id:'Test',width:2800,height:1600,index:3,channels:3,fresh:true};
  const requests=[];
  const read=createViews({dir},async(script,slot)=>{
    const folder=dirname(script);
    const request=JSON.parse(await readFile(join(folder,'request.json')));
    requests.push(request);
    const reply=request.id?{view:item,stf:request.stf}:{slot,pid:100,views:[item]};
    if(request.id){
      const png=Buffer.alloc(64);png.writeUInt32BE(0x89504e47);png.writeUInt32BE(item.width,16);png.writeUInt32BE(item.height,20);
      await writeFile(join(folder,'image.png'),png);
    }
    await writeFile(join(folder,'response.json'),JSON.stringify(reply));
  });
  const get=(query,request=req)=>read(request,new URL('/api/views?'+query,base),base);
  assert.equal((await get('slot=1',{...req,method:'GET'})).status,403);
  assert.equal((await get('slot=1',{...req,headers:{...req.headers,origin:'http://example.test'}})).status,403);
  assert.equal((await get('view=unknown')).status,410);
  assert.equal((await get('slot=0')).status,400);
  assert.equal(requests.length,0);
  const result=await (await get('slot=2')).json();
  assert.equal(result.views[0].fresh,true);
  const image=await get('view='+result.views[0].ref+'&stf=1');
  assert.equal(image.bytes.length,64);
  assert.equal(requests[1].id,item.id);assert.equal(requests[1].stf,true);
  assert.deepEqual(await readdir(dir),[]);
});
