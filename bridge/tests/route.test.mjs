import test from 'node:test';
import assert from 'node:assert/strict';
import { routeInfo, routeNodes, outputRows } from '../../public/route.js';

const node = (id, ...parents) => ({id, src:id+'.jpg', parents:parents.map(id=>({id}))});
const index = list => new Map(list.map(n=>[n.id,n]));

test('automatic follows the last successful image regardless of id', () => {
  const rows=[node('final'),node('corefinal','final'),node('n2'),node('s2'),
    {...node('f2','n2','s2'),name:'二修 · RGB 全幅'},node('newfield','f2'),
    {...node('f3'),name:'无星层'}, {...node('final-v3'),status:'error'}];
  const route=id=>routeInfo(rows,index(rows),id);
  assert.equal(route().automatic.id,'f3');
  assert.deepEqual([...route('f2').keep].sort(),['f2','n2','s2']);
  assert.equal(route('final').target.id,'final');
  rows.push(node('final_v4'),node('crop4','final_v4'));
  assert.equal(route().target.id,'crop4');
});

test('linked display output follows the actual calls without inventing a process',()=>{
  const calls=[node('stars'),node('clean')];
  const image={...node('f2'),name:'v2 final · RGB',processInputs:[{id:'stars'},{id:'clean'}]};
  const job={status:'done',nodes:[image]};
  const graph=outputRows(job,calls);
  assert.equal(calls.length,2);
  assert.equal(graph.at(-1).process,undefined);
  assert.equal(routeInfo(graph,index(graph)).target.id,'f2');
  assert.equal(routeInfo(graph,index(graph)).keep.size,3);
  assert.equal(outputRows({...job,status:'running'},calls),calls);
  assert.equal(outputRows(job,[...calls,node('later')]).length,3);
  assert.equal(outputRows({...job,nodes:[node('unknown')]},calls),calls);
});

test('manual final selection excludes later crops and keeps both merge inputs', () => {
  const rows = [
    node('base'),node('plane','base'),node('flat','base','plane'),node('spcc','flat'),
    node('bxt','spcc'),node('neb','bxt'),node('clean','neb'),node('bxt2','spcc'),
    node('neb2','bxt2'),node('clean2','neb2'),node('stars','bxt2'),node('nd','clean2'),
    node('cand','nd','stars'),node('nebfinal','clean2'),node('final','nebfinal','stars'),node('corefinal','final')
  ];
  const all=index(rows);
  const {latest,target,keep}=routeInfo(rows,all,'final');
  assert.equal(latest.id,'corefinal');
  assert.equal(target.id,'final');
  assert.deepEqual(rows.filter(n=>keep.has(n.id)).map(n=>n.id),
    ['base','plane','flat','spcc','bxt2','neb2','clean2','stars','nebfinal','final']);
  assert.equal(routeInfo(rows,all,'corefinal').keep.size,11);
  assert.equal(routeInfo(rows,all,'missing').target.id,'corefinal');
  const dimmed=routeNodes(rows,all,{keep,dim:true});
  assert.deepEqual(dimmed.filter(n=>n.dimmed).map(n=>n.id),['bxt','neb','clean','nd','cand','corefinal']);
  assert.equal(routeNodes(rows,all,{keep,dim:false}).length,10);
  assert.ok(rows.every(n=>!('dimmed' in n)));
});

test('process route retains external sources and applied masks, skips disabled masks', () => {
  const input=node('input','raw'), mask=node('mask','source'), output=node('out','input');
  output.parents.push({id:mask.id,mask:true});
  const rows=[mask,output,{id:'later',status:'done'},{...node('error'),status:'error'}];
  const all=index([node('raw'),input,node('source'),...rows]);
  const info=routeInfo(rows,all);
  assert.equal(info.latest.id,'out');
  assert.equal(info.target.id,'out');
  assert.deepEqual(info.keep,new Set(['input','raw','out','mask','source']));
  output.mask={enabled:false};
  const disabled=routeInfo(rows,all);
  assert.deepEqual(disabled.keep,new Set(['input','raw','out']));
  assert.equal(routeNodes(rows,all,disabled).find(n=>n.id==='out').parents.length,1);
  assert.equal(routeNodes(rows,all,{...disabled,dim:true}).find(n=>n.id==='mask').dimmed,true);
  assert.equal(routeInfo(rows,all,'later').target.id,'later');
  rows.push(node('added','out'));
  assert.equal(routeInfo(rows,index(rows)).latest.id,'added');
});

test('no preview, empty input, missing or circular references are safe', () => {
  const rows=[{id:'p1',parents:[{id:'missing'},{id:'p2'}]}, {id:'p2',parents:[{id:'p1'}]}];
  const info=routeInfo(rows,index(rows));
  assert.equal(info.latest,undefined);
  assert.equal(info.target.id,'p2');
  assert.equal(info.keep.size,2);
  assert.equal(routeInfo([],new Map()).target,undefined);
});
