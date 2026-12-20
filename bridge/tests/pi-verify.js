#engine v8

// Only interrogate this new PI instance. Never execute a process on an image.
(function(){
   var out=File.fullPath(File.extractDrive(#__FILE__)+File.extractDirectory(#__FILE__)+"/../output/verify/result.json");
   var info={pid:Number(CoreApplication.pid),instance:CoreApplication.instance,ok:false};
   function save(phase){
      info.phase=phase;
      File.writeTextFile(out,JSON.stringify(info));
   }
   try {
      save("start");
      if(ImageWindow.windows.length!==0)throw Error("not an empty test instance");
      var file=File.homeDirectory+"/.pi-moniter/modules/PIMoniterBridge/PIMoniterBridge-pxm.dll";
      info.moduleFile=File.exists(file);
      info.signatureFile=File.exists(File.changeExtension(file,".xsgn"));
      info.registered=typeof PIMoniterBridge==="function";
      info.api=typeof Security.getModuleSignature;
      try {
         info.localSigningEnabled=Settings.readGlobal("Security/EnableLocalSigningIdentity",DataType.Boolean);
      } catch(_) {}
      save("verify signature");
      try{
         info.signature=Security.getModuleSignature(file).valid===true;
      } catch(e) {
         info.verifyError=/Unknown code signing identity/i.test(String(e))?"unknown-identity":"verification-error";
      }
      save("check registration");
      if(!info.registered)throw Error("process unavailable");
      var p=new PIMoniterBridge;
      info.id=p.processId();
      info.category=p.processCategory();
      info.hasPanel=p.canLaunchInterface();
      save("open panel");
      info.opened=p.launchInterface()===true;
      CoreApplication.processEvents();
      for(var i=0;i<20;++i){msleep(100);CoreApplication.processEvents();}
      info.bundledRuntime=File.exists(File.homeDirectory+"/.pi-moniter/modules/PIMoniterBridge/runtime/node.exe");
      var receipt=JSON.parse(File.readTextFile(File.homeDirectory+"/.pi-moniter/modules/PIMoniterBridge/pi-moniter-install.json"));
      info.edition=receipt.edition;
      var dashboard=info.edition==="Dashboard";
      var service=File.exists(File.homeDirectory+"/.pi-moniter/modules/PIMoniterBridge/app/local.mjs");
      info.ok=(dashboard||info.edition==="BridgeOnly")&&info.bundledRuntime===dashboard&&service===dashboard&&
              info.signature===true&&info.opened&&info.id==="PIMoniterBridge"&&info.category==="Utilities";
      save("complete");
   } catch(e) {
      info.line=e.lineNumber;
      info.error=String(e).split("\n")[0].replace(/[0-9]{8,}/g,"...").slice(0,140);
      save(info.phase);
   }
})();
