import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFlow,scopeCalls,collectSources} from '../../public/graphfile.js';
import {readSource} from '../../public/source.js';

const code={instance:'var P = new PixelMath();\r\nP.expression = "图";\n',
  script:'// </script> 保留原文\r\n#include <pjsr/Example.jsh>\n',origin:'provided'};
const item={id:'p1',process:'PixelMath',output:'rgb',stage:'n1',code};
const base={format:'pi-moniter-flow',version:1,deep:true,name:'example',
  nodes:[{id:'p1',process:'PixelMath',name:'rgb',parents:[],x:0,y:0}]};

test('flow round trip preserves instance, script, provenance and exact whitespace, without API paths',async()=>{
  const records=[{...item,details:'/api/parameters/example/p1',src:'/api/image/example/p1'}, {id:'p2'}];
  const sources=await collectSources(records,null,new AbortController().signal);
  const file=parseFlow(JSON.parse(JSON.stringify({...base,sources})));
  assert.deepEqual(file.sources,[item]);
  assert.deepEqual(await readSource(file.sources[0]),code);
  assert.deepEqual(await collectSources(file.sources,null,new AbortController().signal),sources);
  assert.deepEqual(parseFlow(base).sources,[]);
});

test('reject broken, mismatched or active source references and accept either kind of text',async()=>{
  for(const bad of [['bad'],[item,item],[{...item,id:'p2'}],[{...item,process:'Script'}],
      [{...item,code:'/api/code/job/p1'}],[{...item,code:{...code,href:'https://example.invalid'}}],
      [{...item,code:{script:'bad'}}],[{...item,code:{instance:'bad\0'}}],[{...item,code:{instance:'x'.repeat(4194305)}}]]){
    assert.throws(()=>parseFlow({...base,sources:bad}));
  }
  for(const c of [{script:code.script,origin:'different'},{instance:code.instance}]){
    const parsed=parseFlow({...base,sources:[{...item,code:c}]});
    assert.deepEqual(parsed.sources[0].code,c);
  }
  await assert.rejects(collectSources([{...item,code:'bad'}],null,new AbortController().signal),/p1/);
  const ctrl=new AbortController();ctrl.abort();
  await assert.rejects(collectSources([item],null,ctrl.signal),{name:'AbortError'});
});

test('filters hidden calls and keeps an overview code list independent from the layout',()=>{
  const calls=[item,{...item,id:'p2',stage:'n2'},{id:'p3',process:item.process,code,output:item.output}];
  const overview=[{id:'n1',processInputs:[{id:'p3'}]}];
  assert.deepEqual(scopeCalls(overview,calls,false,false),calls);
  assert.deepEqual(scopeCalls(overview,calls,false,true).map(p=>p.id),['p1','p3']);
  assert.deepEqual(scopeCalls(base.nodes,calls,true,false),[item]);
  assert.deepEqual(parseFlow({...base,deep:false,sources:calls}).sources,calls);
});
