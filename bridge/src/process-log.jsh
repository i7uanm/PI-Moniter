#include "source.jsh"

// PJSR. One logger and one serial writer per private task directory.
// No network, no UI calls, no prototype hooks. Only the explicit wrappers are logged.
function PIProcessLog(directory, options) {
   var self = this, serial = 0, images = [], calls = [];
   options = options || {};
   var dir = String(directory).replace(/\\/g, "/").replace(/\/+$/, "");
   if (!/^(?:[A-Za-z]:\/|\/(?!\/))/.test(dir) || /(?:^|\/)\.\.?(?:\/|$)/.test(dir) ||
       !File.directoryExists(dir)) throw Error("Use an existing private local task directory");
   dir += "/";
   self.lastId = null;
   self.lastFile = null;
   self.logErrors = [];
   self.activityErrors = [];
   var scriptSource = options.scriptSource;
   if (options.exportCode !== false && scriptSource === undefined) {
      // PJSR exposes the currently executing entry file through a Script instance.
      try { scriptSource = piMoniterCode(new Script,"Script").script; } catch (_) {}
   }
   var instance = 0, previousActivity = "";
   try {
      var current = CoreApplication.instance;
      if (typeof current === "number" && current > 0 && current <= 65535 && current === Math.floor(current))
         instance = current;
   } catch (_) {}
   self.assertWritten = function () {
      if (self.logErrors.length) throw Error("Missing local process records: " + self.logErrors.join(", "));
   };

   function validId(s) {
      return typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s) &&
         !/^[a-f0-9]{64}$/i.test(s);
   }
   function confirm(list, id) {
      if (!validId(id)) throw Error("Invalid published node ID");
      if (list.indexOf(id) < 0) list.push(id);
   }
   self.confirmImage = function (id) { confirm(images, id); };
   self.confirmProcess = function (id) { confirm(calls, id); };
   (options.publishedImages || []).forEach(self.confirmImage);
   (options.publishedProcesses || []).forEach(self.confirmProcess);
   function known(id) { return images.indexOf(id) >= 0 || calls.indexOf(id) >= 0; }

   function nextId() {
      var id;
      do {
         if (++serial > 999999) throw Error("Task sequence exhausted");
         id = "p" + ("000000" + serial).slice(-6);
      } while (known(id) || File.exists(dir + id + ".json") || File.exists(dir + id + ".tmp") ||
               File.exists(activityPath(id, 0)) || File.exists(activityPath(id, 999999)));
      return id;
   }
   // File.move cannot reliably overwrite an existing destination on every PI
   // version. Publish immutable generations, then retire our own older signal.
   function activityPath(id, sequence) {
      return dir + ".pi-activity-" + id + "-" + ("000000" + sequence).slice(-6) + ".json";
   }
   function signal(row) {
      var timer, closed = false, sequence = 0, first = "", pulse = "";
      function retire(path) {
         if (path) try { File.remove(path); } catch (_) {}
      }
      function publish(number, state) {
         try {
            var dest = activityPath(row.id, number), temp = dest + ".tmp";
            var event = {id:row.id, source:"pjsr", instance:instance, state:state, at:new Date().toISOString()};
            if (row.target) event.view = row.target;
            if (name(row.process)) event.process = row.process;
            if (File.exists(temp) || File.exists(dest) || File.writeTextFile(temp, JSON.stringify(event)) === false ||
                !File.exists(temp) || File.move(temp, dest) === false || !File.exists(dest)) throw Error("activity");
            retire(previousActivity);
            previousActivity = "";
            retire(pulse);
            pulse = "";
            if (!number) first = dest;
            else if (state === "running") pulse = dest;
            else { retire(first); previousActivity = dest; }
         } catch (_) {
            if (self.activityErrors.indexOf(row.id) < 0) self.activityErrors.push(row.id);
         }
      }
      publish(0, "running");
      // Synchronous native processes can block PI's event loop. Only PI may
      // renew this signal. The outside monitor times it out after 60 seconds.
      try {
         timer = new Timer;
         timer.interval = 10;
         timer.periodic = true;
         timer.onTimeout = function () {
            if (!closed && sequence < 999998) publish(++sequence, "running");
         };
         timer.start();
      } catch (_) {}
      return function (state) {
         closed = true;
         if (timer) try { timer.stop(); } catch (_) {}
         publish(999999, state);
      };
   }
   function unsafe(s) {
      return /\\|:\/\/|(?:^|[\s=:,"'(])(?:[a-z]:|~|\.{1,2})?\/[\w.~\u0080-\uffff-]|\b[\w.-]+\/[\w.-]+\.[a-z]{2,5}\b|\S+@\S+\.\S+/i.test(s) ||
         /\b(?:authorization|bearer|pi_writer|cookie|password|passwd|api[-_ ]?key|private[-_ ]?key|access[-_ ]?token|secret|token)\b|#join=|[a-z\d_-]{48,}|(?:\b(?:key|pass|credentials?|auth)|密码|密钥|配对码)\s*[=:：]/i.test(s) ||
         /[\x00-\x1f\x7f\u2028\u2029]|<script\b|#(?:include|define|feature-id)|\b(?:function\b|(?:var|let|const|new|import)\s+\w+|console\.|(?:executeOn|executeGlobal|eval|require|fetch|writeFile|alert|print)\s*\()|=>\s*\{/i.test(s);
   }
   function text(s, max) {
      return typeof s === "string" && s.trim() && s.length <= max && !unsafe(s) ? s.trim() : "";
   }
   function name(s) {
      return text(s, 80) && /^[A-Za-z_][A-Za-z0-9_]*(?:->[A-Za-z_][A-Za-z0-9_]*)?$/.test(s) ? s : "";
   }
   function get(o, key) {
      try { return o[key]; } catch (_) { return undefined; }
   }
   function keepKey(k) {
      return !!text(k, 80) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) &&
         !/path|directory|folder|filename|password|passwd|secret|key$|token|credential|auth|cookie|session|invite|paircode|user(?:name)?$|mail|location|address|gps|longitude|latitude|observer|script|sourcecode|pi_writer|^__|^constructor$|^prototype$|^toJSON$/i.test(k);
   }
   // Extract an explicit parameter list before execution. Never enumerate the Process itself.
   function snapshot(proc, keys, notes) {
      var omitted = false, out = {}, budget = 0;
      function clean(v, depth) {
         if (depth > 16 || ++budget > 6000) throw Error("large");
         if (v === null || typeof v === "boolean") return v;
         if (typeof v === "number" && isFinite(v)) return v;
         if (typeof v === "string") {
            if (v.length <= 24000 && !unsafe(v)) return v;
            omitted = true;
            return "[已隐藏]";
         }
         if (Array.isArray(v)) {
            if (v.length > 6000) throw Error("large");
            var a = [];
            for (var i = 0; i < v.length; ++i) a.push(clean(v[i], depth + 1));
            return a;
         }
         if (v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype ||
             Object.getPrototypeOf(v) === null)) {
            var o = {};
            Object.keys(v).forEach(function (k) {
               if (keepKey(k)) o[k] = clean(v[k], depth + 1);
               else omitted = true;
            });
            return o;
         }
         throw Error("unavailable");
      }
      if (Array.isArray(keys)) keys.forEach(function (k) {
         if (!keepKey(k)) { omitted = true; return; }
         try {
            budget = 0;
            var value = proc[k];
            // Keep simple multi-line PixelMath readable without carrying comment text.
            if (/^expression[123]?$/.test(k) && typeof value === "string" && !/["']/.test(value))
               value = value.replace(/\x2f\*[\s\S]*?\*\x2f/g, " ").replace(/\x2f\x2f[^\r\n]*/g, "").replace(/[\r\n\t]+/g, " ").trim();
            out[k] = clean(value, 0);
            if (JSON.stringify(out).length > 24000) throw Error("large");
         } catch (_) { delete out[k]; omitted = true; }
      });
      if (omitted) notes.push("部分参数不可读、过长或已脱敏");
      if (Object.keys(out).length) return out;
      notes.push("未取得可公开的参数明细");
   }
   // Only a fresh, decodable, same-directory export may be referenced.
   function preview(exporter, leaf, subject, notes) {
      if (typeof exporter !== "function") return;
      var path = dir + leaf;
      try {
         if (File.exists(path) || exporter(path, subject) === false || !File.exists(path)) throw Error("no export");
         var f = new File();
         f.openForReading(path);
         try { if (!(f.size > 0 && f.size <= 2097152)) throw Error("invalid size"); }
         finally { f.close(); }
         var b = new Bitmap(path);
         if (!(b.width > 0 && b.height > 0 && Math.max(b.width, b.height) <= 2400)) throw Error("invalid dimensions");
         return leaf;
      } catch (_) { notes.push("未关联预览 " + leaf); }
   }
   function prepare(proc, view, action, meta, notes) {
      var id = nextId(), actual;
      try { actual = typeof proc.processId === "function" ? proc.processId() : proc.processId; } catch (_) {}
      var row = { id:id, source:"pjsr", instance:instance, process:name(actual) || name(meta.process) || "未核实进程", action:action,
         inputs:[], output:name(meta.output) || "未核实输出", params:text(meta.params, 500) || "未提供可公开的参数摘要" };
      if (Array.isArray(meta.inputs)) meta.inputs.forEach(function (r) {
         if (known(r) && row.inputs.length < 64 && row.inputs.indexOf(r) < 0) row.inputs.push(r);
      });
      if (!row.inputs.length) notes.push("输入尚未发布或未核实");
      else if (row.inputs.length !== meta.inputs.length) notes.push("部分输入未关联");
      if (images.indexOf(meta.stage) >= 0) row.stage = meta.stage;
      var target = name(get(view, "fullId")) || name(get(view, "id"));
      if (target) row.target = target;
      var details = snapshot(proc, meta.keys, notes);
      if (details) row.details = details;
      if (options.exportCode !== false) {
         var code = piMoniterCode(proc,actual,meta.scriptSource || (actual === "Script" ? undefined : scriptSource));
         if (code && code.script && !meta.scriptSource && !options.scriptSource) code.origin = "file";
         if (code) row.code = code;
      }
      if (action === "executeOn") {
         var w = get(view, "window"), mw = get(w, "mask");
         if (mw === null || get(mw, "isNull") === true) row.mask = null;
         else {
            var mv = get(mw, "mainView"), mn = name(get(mv, "id"));
            if (mn) {
               var m = row.mask = {name:mn}, enabled = get(w, "maskEnabled"), inverted = get(w, "maskInverted");
               if (typeof enabled === "boolean") m.enabled = enabled;
               if (typeof inverted === "boolean") m.inverted = inverted;
               if (meta.maskName === mn) {
                  if (known(meta.maskRef)) m.ref = meta.maskRef;
                  if (text(meta.maskMethod, 400)) m.method = text(meta.maskMethod, 400);
               } else if (meta.maskName || meta.maskRef || meta.maskMethod) notes.push("蒙版名称未匹配，未附未核实来源");
               var exporter = meta.exportMask;
               if (exporter === undefined && options.exportMasks === true) exporter = PIProcessLog.savePreview;
               var pic = preview(exporter, id + "-mask.jpg", mv, notes);
               if (pic) m.preview = pic;
            } else notes.push("未能核实目标蒙版");
         }
      }
      return row;
   }
   function invoke(proc, view, action, meta, args) {
      meta = meta || {};
      var notes = [], row, result, failed = true;
      self.lastId = self.lastFile = null;
      try { row = prepare(proc, view, action, meta, notes); }
      catch (_) { self.logErrors.push("preflight-" + serial); }
      var complete = row ? signal(row) : null;
      var start = new Date().getTime();
      try {
         result = proc[action].apply(proc, args);
         failed = false;
         return result;
      } finally {
         // Never replace the native exception or change the original return value.
         if (row) try {
            var end = new Date();
            row.durationMs = Math.max(0, end.getTime() - start);
            row.at = end.toISOString();
            row.status = failed || result === false ? "error" : "done";
            complete(row.status);
            if (failed) notes.unshift("调用抛出异常，原异常交回调用方");
            else if (result === false) notes.unshift("调用返回 false");
            else {
               var pic = preview(meta.exportPreview, row.id + ".jpg", result, notes);
               if (pic) row.preview = pic;
            }
            var info = text(meta.message, 400);
            if (info && notes.join("。").length + info.length < 400) notes.push(info);
            if (notes.length) row.message = notes.join("。");
            var tmp = dir + row.id + ".tmp", finalFile = dir + row.id + ".json";
            if (File.exists(tmp) || File.exists(finalFile)) throw Error("collision");
            if (File.writeTextFile(tmp, JSON.stringify(row)) === false) throw Error("write");
            if (!File.exists(tmp) || File.move(tmp, finalFile) === false || !File.exists(finalFile)) throw Error("write");
            self.lastId = row.id;
            self.lastFile = finalFile;
         } catch (_) { self.logErrors.push(row.id); }
      }
   }
   self.executeOn = function (proc, view, meta) {
      return invoke(proc, view, "executeOn", meta, [view].concat(Array.prototype.slice.call(arguments, 3)));
   };
   self.executeGlobal = function (proc, meta) {
      return invoke(proc, null, "executeGlobal", meta, Array.prototype.slice.call(arguments, 2));
   };
}
// Display-ready images only. Scale a rendered bitmap, never the source view.
PIProcessLog.savePreview = function (file, view) {
   var im = view.image, bitmap = im.render();
   if (bitmap.width !== im.width || bitmap.height !== im.height) return false;
   var size = Math.max(bitmap.width, bitmap.height);
   if (size > 1400) bitmap = bitmap.scaled(1400 / size);
   return bitmap.save(file, 90);
};
