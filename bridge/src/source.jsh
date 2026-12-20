// Local-only source capture. Serialize data, never evaluate recorded JavaScript.
// A Script instance is a wrapper. Preserve its entry file separately and
// distinguish a disk snapshot from a source string supplied by the runner.
function piMoniterCode(p, name, supplied) {
   var code = {}, limit = 4 * 1024 * 1024;
   function valid(s) {
      return typeof s === "string" && s.length <= limit && s.trim().length &&
         !/[\x00\uFFFD]/.test(s);
   }
   try {
      var flags = typeof SourceCodeFlag === "undefined" ? 0 :
         SourceCodeFlag.NoTimeInfo | SourceCodeFlag.NoReadOnlyParams | SourceCodeFlag.NoDescription;
      var js = p.toSource("JavaScript","P",0,flags);
      if (valid(js)) code.instance = js;
   } catch (_) {}
   if (valid(supplied)) {
      code.script = supplied;
      code.origin = "provided";
   } else if (name === "Script") {
      try {
         var path = p.filePath;
         if (typeof path === "string") {
            path = path.replace(/\\/g,"/");
            // Windows x64 PixInsight stores its own scripts with an installation token.
            if (path.indexOf("$PXI_SRCDIR/scripts/") === 0)
               path = "C:/Program Files/PixInsight/src" + path.slice("$PXI_SRCDIR".length);
            if (/^(?:[a-z]:\/|\/(?!\/))[^:<>|"*?\x00-\x1f]+\.js$/i.test(path) &&
                !/(?:^|\/)\.\.?(?:\/|$)/.test(path) && File.exists(path)) {
               var f = new File();
               f.openForReading(path);
               var bytes;
               try { bytes = f.size; } finally { f.close(); }
               if (bytes > 0 && bytes <= limit) {
                  var body = File.readTextFile(path);
                  if (valid(body)) {
                     code.script = body;
                     code.origin = "file";
                  }
               }
            }
         }
      } catch (_) {}
   }
   return code.instance || code.script ? code : undefined;
}
