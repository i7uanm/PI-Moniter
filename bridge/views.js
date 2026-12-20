#engine v8
// Read-only on-demand export. Only a private image copy receives a display transform.
(function () {
   var dir = File.extractDrive(#__FILE__) + File.extractDirectory(#__FILE__);
   var result = {error:"read"};
   function describe(w) {
      var v = w.mainView, im = v.image;
      return {id:v.id, width:im.width, height:im.height, channels:im.numberOfNominalChannels,
         fresh:!!w.isNew, modified:!!w.isModified, index:v.historyIndex};
   }
   try {
      var req = JSON.parse(File.readTextFile(dir+"/request.json"));
      if (Number(CoreApplication.instance) !== req.slot) result = {error:"slot"};
      else if (Date.now() > req.until) result = {error:"expired"};
      else if (!req.id) {
         var views = [], windows = ImageWindow.windows;
         for (var i=0; i<windows.length; i++) {
            var win = windows[i];
            if (!win.isNull && !win.isClosed && !win.isComplexSample) views.push(describe(win));
         }
         result = {views:views, slot:req.slot, pid:Number(CoreApplication.pid)};
      } else if (Number(CoreApplication.pid) !== req.pid) result = {error:"changed"};
      else {
         var w = ImageWindow.windowById(req.id);
         if (!w || w.isNull || w.isClosed || w.isComplexSample) result = {error:"missing"};
         else {
            var v=w.mainView, meta=describe(w);
            if (meta.id!==req.id || meta.width!==req.width || meta.height!==req.height ||
                meta.index!==req.index || meta.channels!==req.channels) result={error:"changed"};
            else {
               var src = v.image, temp=null;
               if (req.stf || src.selectedRect.width!==src.width || src.selectedRect.height!==src.height ||
                   src.firstSelectedChannel!==0 || src.lastSelectedChannel<src.numberOfNominalChannels-1) {
                  temp=new Image(src);
                  temp.resetSelections();
                  if (req.stf) temp.applyDisplayFunction(v.stf);
               }
               var bmp=(temp || src).render(1,false,false);
               if (bmp.width===meta.width && bmp.height===meta.height &&
                   bmp.save(dir+"/image.png",85)!==false && File.exists(dir+"/image.png"))
                  result={view:meta, stf:req.stf};
               if (temp) temp.free();
            }
         }
      }
   } catch (_) { result={error:"read"}; }
   try {
      File.writeTextFile(dir+"/complete.tmp",JSON.stringify(result));
      File.move(dir+"/complete.tmp",dir+"/response.json");
   } catch (_) {}
})();
