// Standalone offline test. Expand the two PJSR includes, then use memory-only
// stand-ins for the UI, image access and files. Never launch PixInsight.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../src/' + name,import.meta.url),'utf8');
const script = new vm.Script(source('PIHistorySnapshot.js')
  .replace(/^#include "(collector\.js|snapshot\.js|source\.jsh)"$/gm,(_,file)=>source(file))
  .replace(/^#(?:engine|feature-id|feature-info).*$/gm,''), {filename:'PIHistorySnapshot.js'});
const root = 'F:/private/.pi-moniter', files = new Map(), dirs = new Set();
const statePath = root+'/snapshot-2-1234.json';
const state = ()=>JSON.parse(files.get(statePath));
const sessionDir = ()=>root+'/capture/'+state().session;
const entry = i=>JSON.parse(files.get(sessionDir()+'/e'+String(i).padStart(8,'0')+'.json'));
const pulse = ()=>JSON.parse(files.get(sessionDir()+'/heartbeat.json'));
let writes=0, errors=0, interrupt=false;
class File {
  static homeDirectory='F:/private';
  static exists(path){return files.has(path);}
  static directoryExists(path){return dirs.has(path);}
  static createDirectory(path,recurse) {
    assert.match(path,/^F:\/private\/\.pi-moniter\/capture\/pi-2-1234-\d{13}$/);
    assert.equal(recurse,true);
    assert(!dirs.has(path));
    dirs.add(path);
  }
  static writeTextFile(path,data) {
    if (interrupt && path===statePath) {interrupt=false;throw Error('interruption');}
    assert.ok(path===statePath || /^F:\/private\/\.pi-moniter\/capture\/pi-2-1234-\d{13}\/(?:heartbeat\.json|e\d{8}\.tmp)$/.test(path));
    writes++;
    files.set(path,data);
  }
  static readTextFile(path){assert.ok(files.has(path));return files.get(path);}
  static move(tmp,dest) {
    assert.ok(files.has(tmp));
    assert.equal(dest,tmp.replace(/\.tmp$/,'.json'));
    assert.ok(!files.has(dest));
    files.set(dest,files.get(tmp));files.delete(tmp);
  }
  openForReading(path){this.size=files.get(path).length;}
  close(){}
}
class Sizer {add(){} addStretch(){}}
class Control {}
let action, disablePhotos, clickDuring;
class CheckBox {
  constructor(parent){(parent.checks ||= []).push(this);}
}
class Dialog {
  ok(){} cancel(){} adjustToContents(){} setFixedSize(){}
  execute() {
    if (disablePhotos) this.checks.forEach(b=>b.checked=false);
    if (clickDuring) clickDuring();
    const button=this[action];
    if (button?.enabled) button.onClick();
  }
}
class MessageBox {execute(){++errors;}}
const im={
  width:100,height:80,numberOfNominalChannels:3,
  render(){return {width:100,height:80,save(path) {
    assert.match(path,/\/e\d{8}(?:-mask)?\.jpg$/);
    assert.ok(!files.has(path));
    files.set(path,'data');
  }};}
};
const processAt = i=>({processId:()=>'HistogramTransformation',H:[[0,i/50,1,0,1]]});
const makeView=(id,uid,n=5)=>({id,uniqueId:uid,isMainView:true,historyIndex:n,
  processing:{length:n,at:processAt},image:im,initialProcessing:[]});
const original=makeView('Nebula','lifetime-1');
const active={mainView:original,currentView:original,mask:{mainView:{id:'Mask',image:im}},maskEnabled:true};
const ctx={File,Dialog,PushButton:Control,Label:Control,CheckBox,VerticalSizer:Sizer,HorizontalSizer:Sizer,
  StdIcon:{Error:1},StdButton:{Ok:1},MessageBox,
  CoreApplication:{instance:2,pid:'1234',startTime:new Date(1700000000000)},
  ImageWindow:{activeWindow:active,windowById:id=>id===active.mainView.id?active:{isNull:true}},
  console:{writeln(){}}
};
function run(button='takeSnapshot',opts={}) {
  action=button;
  disablePhotos=opts.noPhotos;
  clickDuring=opts.clickDuring;
  script.runInNewContext({...ctx},{timeout:2500});
}
function pointer(n){original.historyIndex=n;original.processing.length=Math.max(n,original.processing.length);}

run('cancelCapture');
assert.equal(writes,0);
run();
assert.equal(errors,0);
assert.equal(state().count,1);
assert.equal(entry(1).baseline,true);
assert.equal(entry(1).nextFrom,5);
assert.deepEqual(entry(1).steps,[]);
assert.equal(entry(1).preview,true);
assert.equal(entry(1).maskPreview,true);
assert.equal(pulse().source,'snapshot');
assert.equal(pulse().state,'disconnected');
assert.equal(pulse().stopped,false);
assert.doesNotMatch(JSON.stringify(pulse()),/lifetime/);
const first=sessionDir();
pointer(25);run();
assert.equal(entry(2).steps.length,16);
assert.equal(entry(2).steps[0].index,6);
assert.equal(entry(2).hasMore,true);
assert.equal(entry(2).preview,undefined);
run();
assert.equal(entry(3).reason,'more');
assert.deepEqual(entry(3).steps.map(s=>s.index),[22,23,24,25]);
assert.equal(entry(3).hasMore,false);
assert.equal(entry(3).preview,true);
pointer(26);run('takeSnapshot',{noPhotos:true});
assert.equal(entry(4).steps[0].index,26);
assert.equal(entry(4).preview,undefined);
assert.equal(entry(4).maskPreview,undefined);
assert.equal(entry(4).currentMask,undefined);
const originalWrites=writes;
active.currentView={isPreview:true};run();
active.currentView=active.mainView=makeView('Other','lifetime-2');run();
active.currentView=active.mainView=makeView('Nebula','lifetime-3');run();
active.currentView=active.mainView=original;
original.id='Renamed';run();original.id='Nebula';
assert.equal(writes,originalWrites);
pointer(27);interrupt=true;run();
assert.equal(errors,1);
assert.equal(state().count,4);
assert.equal(entry(5).steps[0].index,27);
pointer(28);run();
assert.equal(state().count,6);
assert.deepEqual(entry(6).steps.map(s=>s.index),[28]);
ctx.ImageWindow.activeWindow={isNull:true};
run('stopCapture');
assert.equal(state().stopped,true);
assert.equal(pulse().stopped,true);
assert.equal(pulse().count,6);
ctx.ImageWindow.activeWindow=active;
run();
assert.notEqual(sessionDir(),first);
assert.equal(entry(1).baseline,true);
assert.equal(entry(1).nextFrom,28);
assert.ok(files.has(first+'/e00000006.json'));
assert.equal(errors,1);
console.log('Manual PJSR snapshot offline checks passed.');
