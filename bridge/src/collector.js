// Embedded PJSR. No view activation, history navigation, processing or source evaluation.
// The native caller supplies a private absolute preview prefix or no prefix at all.
function collectPI(request) {
   var req = request || {}, viewId = req.viewId, warnings = [];
   function warn(code) {
      if (warnings.indexOf(code) < 0) warnings.push(code);
   }
   function failure(code) {
      return { ok:false, viewId:identifier(viewId) || "", error:code };
   }
   function get(o, k) {
      try { return o == null ? undefined : o[k]; } catch (_) { return undefined; }
   }
   function read(o, k, i) {
      var v = get(o, k);
      if (typeof v !== "function") return i === undefined ? v : undefined;
      try { return i === undefined ? o[k]() : o[k](i); } catch (_) { return undefined; }
   }
   function finite(n) { return typeof n === "number" && isFinite(n); }
   function identifier(s) {
      return typeof s === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(s) &&
         !/(?:password|credential|token|pi_writer|secret|api_key|[a-f0-9]{40})/i.test(s) ? s : "";
   }
   function processName(p) { return identifier(read(p, "processId")) || "UnknownProcess"; }
   function count(c) {
      var n = get(c, "length");
      return finite(n) && n >= 0 && n === Math.floor(n) ? n : 0;
   }
   function member(c, i) { return read(c, "at", i) || get(c, i); }
   function timing(p, item) {
      var jd = read(p, "startJD"), seconds = read(p, "executionTime");
      if (finite(jd) && jd > 0 && jd < 10000000) {
         item.startJD = jd;
         item.at = new Date(Math.round((jd - 2440587.5) * 86400000)).toISOString();
      }
      if (finite(seconds) && seconds > 0 && seconds < 9e12) item.durationMs = Math.round(seconds * 1000);
   }
   // Explicit fields only. In particular, never enumerate a Script, an input
   // file list or a plug-in's undocumented properties. Keep tables as arrays.
   var keys = {
      PixelMath:"expression expression1 expression2 expression3 useSingleExpression symbols generateOutput singleThreaded use64BitWorkingImage rescale rescaleLower rescaleUpper truncate truncateLower truncateUpper createNewImage newImageId newImageWidth newImageHeight newImageAlpha newImageColorSpace newImageSampleFormat",
      CurvesTransformation:"R Rt G Gt B Bt K Kt A At L Lt a at b bt c ct H Ht S St",
      HistogramTransformation:"H",
      ScreenTransferFunction:"STF interaction",
      ColorSaturation:"HS HSt hueShift",
      SCNR:"colorToRemove protectionMethod amount preserveLightness",
      BlurXTerminator:"ml_version sharpen_stars adjust_star_halos sharpen_nonstellar auto_nonstellar_radius nonstellar_diameter correct_only correct_first luminance_only",
      NoiseXTerminator:"ml_version iterations denoise_intensity_low_freq denoise_intensity_high_freq denoise_color_low_freq denoise_color_high_freq frequency_separation color_separation separation_frequency denoise detail",
      StarXTerminator:"ml_version stars output_stars unscreen overlap remove_stars remove_spikes remove_aureoles remove_reflections remove_halos",
      StarNet2:"stride mask generateStars linear",
      StarMask:"noiseThreshold layers shadowsClipping midtonesBalance highlightsClipping largeScaleGrowth smallScaleGrowth smoothness invert",
      RangeSelection:"lowRange highRange fuzziness smoothness toLightness screening invert",
      Convolution:"mode sigma shape ratio rotationAngle rescaleHighPass",
      MorphologicalTransformation:"operator interlacingDistance lowThreshold highThreshold numberOfIterations amount selectionPoint structureSize structureWayTable",
      MultiscaleLinearTransform:"layers transform scalingFunctionData scalingFunctionRowFilter scalingFunctionColFilter linearMask linearMaskAmpFactor linearMaskSmoothness linearMaskInverted toLuminance toChrominance",
      MultiscaleMedianTransform:"layers medianWaveletTransform scaleDelta linearMask linearMaskAmpFactor linearMaskSmoothness linearMaskInverted toLuminance toChrominance",
      LocalHistogramEqualization:"radius histogramBins slopeLimit amount circularKernel",
      HDRMultiscaleTransform:"numberOfLayers numberOfIterations invertedIterations overdrive medianTransform onlyLightness lightnessMask",
      MaskedStretch:"targetBackground numberOfIterations clippingFraction maskType",
      ArcsinhStretch:"stretch blackPoint protectHighlights useRgbws",
      LinearFit:"referenceViewId rejectLow rejectHigh",
      ChannelCombination:"colorSpace channels",
      ChannelExtraction:"colorSpace channels sampleFormat",
      LRGBCombination:"channels mL mC clipHighlights noiseReduction layersRemoved layersProtected",
      DynamicBackgroundExtraction:"tolerance shadowsRelaxation smoothingFactor defaultSampleRadius minSampleWeight correction normalize discardModel replaceTarget",
      AutomaticBackgroundExtractor:"polyDegree tolerance deviation unbalance boxSize boxSeparation correction normalize discardModel replaceTarget",
      BackgroundNeutralization:"backgroundReferenceViewId backgroundLow backgroundHigh mode targetBackground",
      SpectrophotometricColorCalibration:"whiteReferenceName narrowbandMode backgroundNeutralization backgroundReferenceViewId backgroundLow backgroundHigh",
      Crop:"leftMargin topMargin rightMargin bottomMargin mode fillColor",
      DynamicCrop:"centerX centerY width height angle scaleX scaleY interpolation",
      Resample:"xSize ySize mode absoluteMode interpolation",
      IntegerResample:"zoomFactor downsamplingMode",
      NewImage:"id width height numberOfChannels colorSpace sampleFormat",
      ImageIdentifier:"id"
   };
   function formula(s) {
      if (s.length > 16000) return;
      s = s.replace(/\x2f\*[\s\S]*?\*\x2f/g, " ").replace(/\x2f\x2f[^\r\n]*/g, "").replace(/[\r\n\t]+/g, " ").trim();
      if (/[^a-z0-9_$ \.,;:+\-*\/^%<>!=&|?~()[\]]/i.test(s) ||
          /(?:^|[=;,(])\s*\/|[a-z]:\/|\.\.\/|\/[\w.-]+\.[a-z]{2,}\b|\b(?:password|token|secret|authorization|api_key|pi_writer|bearer|function|eval|require|import|new|const|var|let|executeOn|executeGlobal)\b|[a-z0-9_-]{48,}/i.test(s)) return;
      return s;
   }
   function parameters(p, name) {
      var out = {}, list = Object.prototype.hasOwnProperty.call(keys, name) ? keys[name].split(" ") : [];
      var budget = 5500, size = 0;
      function safe(x, depth) {
         if (--budget < 0 || depth > 6) return;
         if (typeof x === "boolean" || finite(x)) return x;
         if (typeof x === "string") return x === "" || identifier(x) ? x : undefined;
         if (!Array.isArray(x) || x.length > budget) return;
         var a = [];
         for (var i = 0; i < x.length; ++i) {
            var value = safe(x[i], depth + 1);
            if (value === undefined) return;
            a.push(value);
         }
         return a;
      }
      for (var i = 0; i < list.length; ++i) {
         var k = list[i], raw = get(p,k);
         if (raw === undefined || raw === null || typeof raw === "function") continue;
         var value = name === "PixelMath" && /^(expression[123]?|symbols)$/.test(k) && typeof raw === "string"
            ? formula(raw) : safe(raw, 0);
         if (value === undefined) { warn("parameter_omitted"); continue; }
         var bytes = JSON.stringify(value).length + k.length + 4;
         if (size + bytes > 23000) { warn("parameter_limit"); continue; }
         out[k] = value;
         size += bytes;
      }
      return out;
   }
   function maskData(value, enabled, inverted) {
      var name = identifier(value) || identifier(get(value,"name")) || identifier(get(value,"id")) ||
         identifier(get(get(value,"mainView"),"id"));
      if (!name) return;
      var m = {name:name};
      if (typeof enabled !== "boolean") enabled = get(value,"enabled");
      if (typeof inverted !== "boolean") inverted = get(value,"inverted");
      if (typeof enabled === "boolean") m.enabled = enabled;
      if (typeof inverted === "boolean") m.inverted = inverted;
      return m;
   }
   // Some runtime versions do not expose per-entry mask metadata. Missing
   // means unknown. A window's present-day mask cannot fill a historical gap.
   function historyMask(container, p, i) {
      if (read(container, "hasMask", i) === false) return null;
      // PI 1.9.6: maskId(i) is empty both for an unmasked call and a
      // disabled mask. The history can establish use, not window attachment.
      var applied=read(container,"maskId",i);
      if(applied==="") return null;
      var value = read(container,"maskIdAt",i) || read(container,"maskAt",i) ||
         applied || read(container,"mask",i) || get(p,"maskId");
      if (!value) return;
      var enabled = read(container,"isMaskEnabled",i), inverted = read(container,"isMaskInverted",i);
      if (enabled === undefined) enabled = read(container,"maskEnabledAt",i);
      if (inverted === undefined) inverted = read(container,"maskInvertedAt",i);
      if (inverted === undefined) inverted = read(container,"maskInverted",i);
      if (enabled===undefined && identifier(applied)) enabled=true;
      return maskData(value, enabled, inverted);
   }
   // Deterministic change detector over the safe, observable history.
   function fold(seed, text) {
      var h = seed;
      for (var i = 0; i < text.length; ++i) h = ((h << 5) - h + text.charCodeAt(i)) >>> 0;
      return h;
   }
   function hex(n) { return ("00000000" + n.toString(16)).slice(-8); }
   function record(c, i, p, depth, withCode) {
      if (!p) throw Error("missing history instance");
      var pid = processName(p), data = parameters(p,pid);
      var s = {index:i+1, process:pid, details:data};
      timing(p,s);
      var m = historyMask(c,p,i);
      if (m !== undefined) s.mask = m;
      if (pid === "ProcessContainer") {
         var n = count(p);
         s.childCount = n;
         s.children = [];
         for (var j = 0; j < n && depth < 3 && childBudget > 0; ++j) {
            --childBudget;
            var child = member(p,j);
            if (child) {
               var childStep=record(p,j,child,depth+1,withCode);
               var enabled=read(p,"isEnabled",j);
               if (enabled===undefined) enabled=read(p,"enabled",j);
               if (typeof enabled==="boolean") childStep.enabled=enabled;
               s.children.push(childStep);
            }
         }
         if (s.children.length !== n) warn("container_incomplete");
      }
      var summary = JSON.stringify(data);
      s.params = summary === "{}" ? (pid === "ProcessContainer" ? "子项 " + s.childCount : "未取得可公开的参数")
         : summary.length > 360 ? summary.slice(0,356) + "…" : summary;
      s.fingerprint = hex(fold(5381,JSON.stringify(s,function(k,v){return k==="code"?undefined:v;})));
      // Only serialize the new page, after computing the history key.
      // A script file change must never cause a false undo/redo branch.
      if (withCode && req.exportCode === true && typeof piMoniterCode === "function") {
         var code = piMoniterCode(p,pid);
         if (code) {
            var size = JSON.stringify(code).length;
            if (size <= codeBudget) { s.code = code; codeBudget -= size; }
            else warn("code_limit");
         }
      }
      return s;
   }
   function prefixOK(base) {
      if (typeof base !== "string" || base.length > 1000 ||
          !/^(?:[a-z]:\/|\/)[^:<>|"*?\\\x00-\x1f]+\/[a-z0-9_-]+$/i.test(base) ||
          /\/\/|(?:^|\/)\.{1,2}(?:\/|$)|[. ]\/|\/@/.test(base)) return false;
      return File.directoryExists(base.slice(0,base.lastIndexOf("/")));
   }
   function savePreview(view, path) {
      try {
         if (File.exists(path)) return false;
         var im = view.image, rect = get(im,"selectedRect"), channels = get(im,"numberOfNominalChannels");
         if (rect && (rect.width !== im.width || rect.height !== im.height)) return false;
         if (channels > 1 && get(im,"firstSelectedChannel") === get(im,"lastSelectedChannel") &&
             get(im,"firstSelectedChannel") !== undefined) return false;
         var z = Math.ceil(Math.max(im.width,im.height) / 1200);
         if (z < 1 || z > 256) return false;
         // Native reduced bitmap, no full-size image duplicate, STF or view edits.
         var bitmap = im.render(z === 1 ? 1 : -z, false, true);
         if (!bitmap || !(bitmap.width > 0 && bitmap.height > 0) ||
             Math.max(bitmap.width,bitmap.height) > 1200 || File.exists(path)) return false;
         if (bitmap.save(path,87) === false || !File.exists(path)) return false;
         var f = new File();
         f.openForReading(path);
         try { return f.size > 0 && f.size <= 2097152; }
         finally { f.close(); }
      } catch (_) { return false; }
   }
   if (!identifier(viewId)) return failure("invalid_view_id");
   var from = req.from === undefined ? -1 : req.from;
   if (!finite(from) || from < -1 || Math.floor(from) !== from) return failure("invalid_cursor");
   var limit = finite(req.limit) && req.limit >= 1 ? Math.min(64,Math.floor(req.limit)) : 16;
   var childBudget = 0, codeBudget = 10 * 1024 * 1024;
   try {
      var w = ImageWindow.windowById(viewId), v = get(w,"mainView");
      if (!w || w.isNull || !v || v.isNull || v.id !== viewId || v.isPreview) return failure("view_missing");
      var im = v.image, index = v.historyIndex, c = v.processing, n = count(c);
      if (!finite(index) || index < 0 || index > n || index !== Math.floor(index)) return failure("history_unavailable");
      var baseline = from === -1, truncated = from > index, first = baseline || truncated ? index : from;
      var end = Math.min(first + limit,index);
      var out = {ok:true,viewId:viewId,width:im.width,height:im.height,channels:im.numberOfNominalChannels,
         historyIndex:index,historyLength:n,baseline:baseline,from:from,truncated:truncated,hasMore:end<index,
         nextFrom:end,fromFingerprint:null,initial:[],steps:[],warnings:warnings};
      var init = get(v,"initialProcessing");
      var container = init && (processName(init) === "ProcessContainer" || finite(get(init,"length")));
      var size = out.initialLength = container ? count(init) : init ? 1 : 0;
      var last = size ? (container ? member(init,size-1) : init) : null;
      var seed = fold(5381,"initial|" + size); // Renaming a view does not modify its history.
      out.historyKeys = [];
      if (last) {
         childBudget = 24;
         var initial = record(container ? init : null,size-1,last,0,req.includeInitial === true);
         initial.source = "initialProcessing";
         out.createdBy = initial.process;
         seed = fold(seed,initial.fingerprint);
         if (req.includeInitial === true) out.initial.push(initial);
      }
      if (from === 0) out.fromFingerprint = hex(seed);
      if (end === 0) out.nextFingerprint = hex(seed);
      for (var i = 0; i < index; ++i) {
         childBudget = 24;
         var s = record(c,i,member(c,i),0,i >= first && i < end);
         out.historyKeys.push(s.fingerprint);
         seed = fold(seed,s.fingerprint);
         if (i + 1 === from) out.fromFingerprint = hex(seed);
         if (i + 1 === end) out.nextFingerprint = hex(seed);
         if (i >= first && i < end) out.steps.push(s);
      }
      out.fingerprint = hex(seed);
      var current = get(w,"mask");
      if (current === null || get(current,"isNull") === true) out.currentMask = null;
      else if (current) {
         var currentInfo = maskData(current,get(w,"maskEnabled"),get(w,"maskInverted"));
         if (currentInfo && req.exportMask !== false) {
            out.currentMask = currentInfo;
            // Only describe the attached mask as seen now. No navigation, no assumptions
            // about the historical version that was in place during execution.
            try {
               var mv=current.mainView, mc=mv.processing, mi=mv.historyIndex, orig=mv.initialProcessing;
               if (finite(mi) && mi>=0 && mi<=count(mc)) {
                  currentInfo.index=mi;
                  currentInfo.lineage=[];
                  if (count(orig)) currentInfo.lineage.push(processName(member(orig,count(orig)-1)));
                  for(var j=Math.max(0,mi-8);j<mi;++j) {
                     var mp=member(mc,j);
                     currentInfo.lineage.push(processName(mp));
                     if(j===mi-1){
                        childBudget=24;
                        currentInfo.last=record(mc,j,mp,0).fingerprint;
                     }
                  }
                  if(mi>8) currentInfo.partial=true;
               }
            } catch (_) { warn("mask_history_unavailable"); }
         }
      }
      if (!out.hasMore && req.previewBase) {
         var base = typeof req.previewBase === "string" ? req.previewBase.replace(/\\/g,"/") : "";
         if (!prefixOK(base)) warn("invalid_preview_prefix");
         else {
            out.preview = savePreview(v,base + ".jpg");
            if (!out.preview) warn("preview_unavailable");
            if (out.currentMask && req.exportMask !== false) {
               out.maskPreview = savePreview(current.mainView,base + "-mask.jpg");
               if (!out.maskPreview) warn("mask_preview_unavailable");
            }
         }
      }
      return out;
   } catch (_) { return failure("collection_unavailable"); }
}
