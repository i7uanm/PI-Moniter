// Offline PJSR test doubles. Never starts PI or writes an image.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../src/collector.js',import.meta.url),'utf8');
let calls = 0, hiddenGets = 0;
const files = new Map();
class File {
  static exists(name) { return files.has(name); }
  static directoryExists(dir) { return dir === 'F:/private/session'; }
  openForReading(name) { this.size = files.get(name); }
  close() {}
}
function image(channels) {
  return {
    width:9456, height:6040, numberOfNominalChannels:channels,
    render(z,alpha,fast) {
      calls++;
      assert.equal(z,-8);
      assert.equal(alpha,false);
      assert.equal(fast,true);
      return {width:1182,height:755,save(name,q) {
        assert.equal(q,87);
        assert.ok(!files.has(name));
        files.set(name,12345);
        return this;
      }};
    }
  };
}
function proc(name,params={}) {
  return {
    processId:()=>name, executionTime:()=>1.125, startJD:()=>2451545.0,
    get filePath() { hiddenGets++; throw Error('private'); },
    get toSource() { hiddenGets++; throw Error('private'); },
    ...params,
  };
}
function container(items) {
  return proc('ProcessContainer',{length:items.length,at:i=>items[i]});
}
const pm=proc('PixelMath',{
  expression:'// private\nmax(0,$T[0]-0.7*Ha)/2 /* private */',
  expression1:'C:/private/file.js', expression2:'var user = 42', expression3:'local/file.xisf', symbols:'secret=private', rescale:false, truncate:true
});
const curve=proc('CurvesTransformation',{K:[[0,0],[.5,.37],[1,1]],Kt:0});
const noise=proc('NoiseXTerminator',{denoise_intensity_low_freq:.27,iterations:3});
const group=container([noise,proc('Script',{params:'private',code:'private'})]);
const history=container([pm,curve,group,proc('UnsharpMask')]);
history.maskAt=i=>i===1?'HistoricalMask':undefined;
history.isMaskInverted=i=>i===1;
const view={
  id:'Nebula',image:image(3),historyIndex:3,processing:history,
  initialProcessing:container([proc('ImageIntegration'),proc('ChannelCombination',{channels:[[true,'H'],[true,'S'],[true,'O']]})])
};
const mask={mainView:{id:'Now',image:image(1)}};
const window={mainView:view,mask,maskEnabled:false,maskInverted:true};
const env={File,ImageWindow:{windowById:id=>id==='Nebula'?window:{isNull:true}}};
const collect=vm.runInNewContext(script+'\ncollectPI',env);
function sample(request) {return JSON.parse(JSON.stringify(collect({viewId:'Nebula',...request})));}
const base='F:/private/session/';
const initial=sample({from:-1,previewBase:base+'before'});
assert.ok(initial.ok && initial.baseline && initial.preview && initial.maskPreview);
assert.equal(initial.initial.length,0);
assert.equal(initial.createdBy,'ChannelCombination');
assert.equal(initial.initialLength,2);
assert.equal(initial.steps.length,0);
assert.equal(initial.historyLength,4);
assert.equal(initial.historyIndex,3);
assert.equal(initial.nextFrom,3);
assert.deepEqual(initial.currentMask,{name:'Now',enabled:false,inverted:true});
assert.equal(calls,2);
const born=sample({from:-1,includeInitial:true});
assert.equal(born.initial.length,1);
assert.equal(born.initial[0].source,'initialProcessing');
assert.equal(born.initial[0].index,2);
assert.equal(born.initial[0].process,'ChannelCombination');
assert.equal(initial.fingerprint,born.fingerprint);
const first=sample({from:0,limit:1,previewBase:base+'page'});
assert.equal(first.hasMore,true);
assert.equal(first.steps.length,1);
assert.equal(first.steps[0].index,1);
assert.equal(first.steps[0].at,'2000-01-01T12:00:00.000Z');
assert.equal(first.steps[0].durationMs,1125);
assert.equal('mask' in first.steps[0],false);
assert.deepEqual(first.steps[0].details,{expression:'max(0,$T[0]-0.7*Ha)/2',rescale:false,truncate:true});
assert.equal(calls,2);
const last=sample({from:first.nextFrom,limit:2,previewBase:base+'page',exportMask:false});
assert.equal(last.hasMore,false);
assert.equal(last.preview,true);
assert.equal('maskPreview' in last,false);
assert.equal(calls,3);
assert.equal(last.fromFingerprint,first.nextFingerprint);
assert.equal(last.nextFingerprint,initial.fingerprint);
assert.deepEqual(last.steps.map(s=>s.index),[2,3]);
assert.deepEqual(last.steps[0].mask,{name:'HistoricalMask',inverted:true});
assert.deepEqual(last.steps[0].details.K,curve.K);
assert.equal(last.steps[1].children[0].details.iterations,3);
assert.equal(last.steps[1].children[1].process,'Script');
assert.doesNotMatch(JSON.stringify(last),/private/);
assert.equal(hiddenGets,0);
const same=sample({from:3});
assert.deepEqual(same.steps,[]);
assert.equal(same.fromFingerprint,initial.fingerprint);
view.historyIndex=1;
const back=sample({from:3});
assert.ok(back.truncated);
assert.equal(back.steps.length,0);
assert.equal(back.fingerprint,first.nextFingerprint);
view.historyIndex=3;
assert.equal(sample({from:1}).fingerprint,initial.fingerprint);
curve.K[1][1]=.48;
const revised=sample({from:3});
assert.notEqual(revised.fromFingerprint,initial.fingerprint);
assert.equal(revised.steps.length,0);
assert.equal(sample({from:0}).steps[1].details.K[1][1],.48);
assert.equal(view.historyIndex,3);
window.mask=null;
assert.equal(sample({from:3}).currentMask,null);
assert.equal(sample({viewId:'Other'}).ok,false);
assert.equal(sample({viewId:'Nebula->Preview01'}).ok,false);
for (const prefix of ['','relative/p01','F:/private/session/../other/p01','//server/share/p01',base+'before']) {
  const sampleResult=sample({from:3,previewBase:prefix});
  assert.ok(!sampleResult.preview);
}
assert.equal(calls,3);
delete window.mask;
view.processing=container(Array.from({length:20},()=>proc('Script',{startJD:()=>0,executionTime:()=>0})));
view.historyIndex=20;
const large=sample({from:0});
assert.equal(large.hasMore,true);
assert.equal(large.steps.length,16);
assert.equal('currentMask' in large,false);
assert.ok(!('at' in large.steps[0]) && !('durationMs' in large.steps[0]));
console.log('Collector offline checks passed.');
