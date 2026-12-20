
// Only run from run-isolated.ps1 on a new desktop, with empty scratch views.
(function(){
   var root=smokeRoot;
   if (!/\/pi-moniter\/bridge\/output\/smoke$/i.test(root) || !File.directoryExists(root)) return;
   var r={pid:Number(CoreApplication.pid),instance:CoreApplication.instance,ok:false,phase:"guard"};
   function mark(phase) { r.phase=phase; File.writeTextFile(root+"/result.json",JSON.stringify(r)); }
   var w,m;
   try {
      mark("started");

      if (r.instance<2 || ImageWindow.windows.length!==0) throw Error("need a fresh nonprimary instance");
      var dir=root+"/pi-"+r.instance+"-"+r.pid+"-"+Date.now();
      r.session=dir.slice(root.length+1);
      File.createDirectory(dir);
      mark("scratch");
      var probe = new Script;
      r.sourceDir = typeof CoreApplication.sourceDirectory;
      r.dirProps = Object.getOwnPropertyNames(CoreApplication).filter(function(x){return /directory/i.test(x);});
      var testCode = piMoniterCode(probe,"Script");
      r.scriptSource = !!(testCode && testCode.script && testCode.script.indexOf("smokeRoot")>=0);
      r.scriptWrapper = !!(testCode && testCode.instance && testCode.instance.indexOf("var P = new Script;")>=0);
      mark("source");
      w=new ImageWindow(192,128,3,32,true,true,"PMTest");
      m=new ImageWindow(192,128,1,32,true,false,"PMMask");
      var logDir=dir+"/wrapped";
      File.createDirectory(logDir);
      var log=new PIProcessLog(logDir,{exportMasks:true});
      function apply(win,expr) {
         var pm=new PixelMath;
         pm.expression=expr;pm.useSingleExpression=true;pm.generateOutput=true;
         pm.createNewImage=false;pm.showNewImage=false;pm.noGUIMessages=true;
         var meta={keys:["expression","generateOutput"],params:"expression="+expr,output:win.mainView.id,
            exportPreview:function(file){return PIProcessLog.savePreview(file,win.mainView);}};
         if(win===w){meta.maskName="PMMask";meta.maskRef="p000001";meta.maskMethod="PixelMath 0.7";}
         if(!log.executeOn(pm,win.mainView,meta)) throw Error("pixelmath");
         log.assertWritten();
         log.confirmProcess(log.lastId);
      }
      function snap(seq,track,win,previous,reason) {
         mark("snapshot "+seq);
         var rc=snapshotPI(dir,seq,track,win.mainView.id,previous,reason,true,true);
         if(rc!==1)throw Error("snapshot "+seq+" returned "+rc);
      }
      snap(1,1,w,0,"bound");snap(2,2,m,0,"bound");
      mark("mask");apply(m,"0.7");snap(3,2,m,2,"updated");
      w.setMask(m,true);w.maskEnabled=true;
      mark("masked process");apply(w,"0.42");
      var pc=w.mainView.processing;
      r.history={index:w.mainView.historyIndex,length:pc.length};
      r.history.name=typeof pc.at==="function"?pc.at(0).processId():"no at";
      snap(4,1,w,1,"updated");
      w.removeMask();
      var after=collectPI({viewId:w.mainView.id,from:0});
      r.history.detached=after.steps[0].mask;
      w.setMask(m,true);
      w.undo();snap(5,1,w,4,"updated");
      w.redo();snap(6,1,w,5,"updated");
      w.undo();apply(w,"0.55");snap(7,1,w,6,"updated");
      r.history.unmasked=m.mainView.processing.maskId(0);
      w.maskEnabled=false;
      var next=new PixelMath;
      next.expression="0.15";next.useSingleExpression=true;next.generateOutput=true;
      next.executeOn(w.mainView);
      r.history.disabled=w.mainView.processing.maskId(1);
      r.history.secondEnabled=w.mainView.processing.enabled(1);
      mark("verify records");
      var entry=JSON.parse(File.readTextFile(dir+"/e00000004.json"));
      var wrapped=JSON.parse(File.readTextFile(logDir+"/p000002.json"));
      if(r.history.name!=="PixelMath"||r.history.detached.name!=="PMMask"||!r.history.detached.inverted||
         !r.history.detached.enabled||r.history.unmasked!==""||r.history.disabled!==""||
         !entry.preview||!entry.maskPreview||entry.steps[0].details.expression!=="0.42"||
         !r.scriptSource || !r.scriptWrapper || !entry.steps[0].code || !wrapped.code || !wrapped.code.script ||
         entry.steps[0].code.instance.indexOf("var P = new PixelMath;")<0 ||
         wrapped.code.instance.indexOf('P.expression = "0.42";')<0 ||
         !wrapped.mask.inverted||!wrapped.mask.preview||!wrapped.preview||wrapped.source!=="pjsr"||
         wrapped.mask.ref!=="p000001"||wrapped.instance!==r.instance||
         !JSON.parse(File.readTextFile(dir+"/e00000007.json")).replaced)
         throw Error("Capture output mismatch");
      File.writeTextFile(dir+"/heartbeat.json",JSON.stringify({version:1,source:"snapshot",instance:r.instance,pid:r.pid,
         state:"disconnected",count:7,missed:0,stopped:true}));
      r.ok=true;mark("complete");
   } catch(e) {
      r.error=String(e).slice(0,300);r.line=e.lineNumber;mark(r.phase);
   } finally {
      if(w&&!w.isNull)w.forceClose();
      if(m&&!m.isNull)m.forceClose();
   }
})();
