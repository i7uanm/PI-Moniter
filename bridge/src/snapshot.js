// This file runs inside the PI JavaScript runtime. All code is compiled in.
// Each read produces an immutable file. The last committed page is the cursor.
function snapshotPI(dir, seq, track, viewId, previous, reason, photos, masks, code) {
   function stem(s) { return dir + '/e' + ('00000000' + s).slice(-8); }
   var path=stem(seq), tmp=path+'.tmp', dest=path+'.json';
   if (File.exists(dest)) return 0;
   var old=previous ? JSON.parse(File.readTextFile(stem(previous)+'.json')) : null;
   var req={viewId:viewId,from:old?old.nextFrom:(reason==='created'?0:-1),limit:16,
      includeInitial:!old&&reason==='created',previewBase:photos?path:'',exportMask:masks,exportCode:code!==false};
   var result;
   if (reason==='closed') {
      result={ok:true,closed:true,viewId:viewId,steps:[]};
   } else {
      result=collectPI(req);
      if (!result || !result.ok) return 0;
      var mismatch = old && req.from>=0 && result.historyIndex>=req.from &&
          old.nextFingerprint && result.fromFingerprint && old.nextFingerprint!==result.fromFingerprint;
      if (old && result.truncated && old.historyKeys && result.historyKeys)
         for (var k=0;k<result.historyIndex;++k)
            if (old.historyKeys[k]!==result.historyKeys[k]) { mismatch=true; break; }
      if (mismatch) {
         // Re-read the active branch. Never navigate the history to render a past step.
         var hadPreview=result.preview, hadMask=result.maskPreview;
         req.from=0;
         if (hadPreview || hadMask) req.previewBase='';
         result=collectPI(req);
         if (!result || !result.ok) return 0;
         result.replaced=true;
         result.pendingPreview=hadPreview===true;
         result.pendingMask=hadMask===true;
         if(!result.hasMore){
            if(hadPreview)result.preview=true;
            if(hadMask)result.maskPreview=true;
         }
      }
      if (result.nextFrom==null) result.nextFrom=result.historyIndex;
      if (!result.nextFingerprint) result.nextFingerprint=result.fingerprint;
   }
   result.version=1;
   result.seq=seq;
   result.track=track;
   result.reason=reason;
   result.capturedAt=new Date().toISOString();
   // A user can disallow even a display-only mask snapshot.
   if(!masks){delete result.currentMask;delete result.maskPreview;}
   File.writeTextFile(tmp,JSON.stringify(result));
   File.move(tmp,dest);
   return result.hasMore?2:1;
}
