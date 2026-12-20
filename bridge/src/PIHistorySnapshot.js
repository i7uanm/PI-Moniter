#engine v8

#feature-id PIHistorySnapshot : Utilities > PIHistorySnapshot
#feature-info <b>PI Moniter</b> &mdash; 手动保存当前主视图的历史增量。仅写入本机，退出后不继续监控。
#include "source.jsh"
#include "collector.js"
#include "snapshot.js"

// One invocation captures at most one 16-step page. No persistent timer,
// background job, image processing, history navigation or network access.
function runPIHistorySnapshot() {
   var slot = Number(CoreApplication.instance), pid = Number(CoreApplication.pid);
   var started = CoreApplication.startTime.getTime();
   if (!(slot >= 1 && slot <= 256 && slot === Math.floor(slot) &&
         pid > 0 && pid === Math.floor(pid) && isFinite(started))) throw Error("identity");
   var home = String(File.homeDirectory).replace(/\\/g,"/").replace(/\/+$/,"");
   if (!/^(?:[a-z]:\/|\/(?!\/))/i.test(home) || /(?:^|\/)\.\.?(?:\/|$)/.test(home)) throw Error("home");
   var root = home + "/.pi-moniter", prefix = "pi-" + slot + "-" + pid + "-";
   var cursor = root + "/snapshot-" + slot + "-" + pid + ".json";
   var last = File.exists(cursor) ? JSON.parse(File.readTextFile(cursor)) : null;
   if (last && last.started !== started) last = null; // A reused PID is a different PI session.
   if (last && (last.version !== 1 || typeof last.stopped !== "boolean" ||
       typeof last.session !== "string" || last.session.indexOf(prefix) !== 0 ||
       !/^\d{13}$/.test(last.session.slice(prefix.length)) ||
       !/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(last.viewId) || !last.uid ||
       !Number.isSafeInteger(last.count) || last.count < 1 || last.count > 99999999 ||
       !Number.isSafeInteger(last.missed) || last.missed < 0)) throw Error("cursor");
   var bound = !!last && !last.stopped;
   var stamp = new Date().getTime();
   if (last) stamp = Math.max(stamp,Number(last.session.slice(prefix.length)) + 1);
   var session = bound ? last.session : prefix + stamp;
   var dir = root + "/capture/" + session;
   function active() {
      var win = ImageWindow.activeWindow;
      if (!win || win.isNull || (win.currentView && win.currentView.isPreview)) return null;
      var v = win.mainView;
      return v && !v.isNull && v.isMainView && v.uniqueId ? v : null;
   }
   var view = active();
   var matches = !!view && (!bound || (last.uid === view.uniqueId && last.viewId === view.id));
   var dialog = new Dialog, action = "";
   dialog.windowTitle = "PI Moniter · 手动历史快照";
   var text = new Label(dialog);
   text.useRichText = false;
   text.text = (bound ? "已绑定 " + last.viewId + "　·　已保存 " + last.count + " 页" :
      "首次绑定当前主视图，只保存基线，不补录之前的历史。") + "\n" +
      (matches ? "当前主视图　" + view.id :
         bound ? "请选择原来的主视图。已关闭或改名时，请停止后重新绑定。" : "请先选中一个主视图。") +
      "\n会话　" + session + "\n只在本次运行时保存到本机。网页同步由本机助手负责。";
   var photos = new CheckBox(dialog), masks = new CheckBox(dialog), code = new CheckBox(dialog);
   code.text = "保存完整实例和脚本源码（可能含本机路径）";
   code.checked = bound ? last.code === true : true;
   code.enabled = matches;
   photos.text = "保存图像缩略图（不含屏幕拉伸）";
   photos.checked = bound ? last.photos === true : true;
   masks.text = "包含当前蒙版信息及缩略图";
   masks.checked = bound ? last.masks === true : true;
   photos.enabled = masks.enabled = matches;
   var buttons = new HorizontalSizer;
   buttons.spacing = 7;
   function button(label, key, enabled) {
      var b = new PushButton(dialog);
      b.text = label;
      b.enabled = enabled;
      b.onClick = function() {
         action = key;
         if (key) dialog.ok(); else dialog.cancel();
      };
      buttons.add(b);
      return b;
   }
   if (bound) dialog.stopCapture = button("停止绑定","stop",true);
   buttons.addStretch();
   dialog.cancelCapture = button("取消","",true);
   dialog.takeSnapshot = button(!bound ? "绑定并保存基线" : last.more ? "保存下一页" : "保存新增步骤","capture",matches);
   dialog.takeSnapshot.defaultButton = matches;
   dialog.sizer = new VerticalSizer;
   dialog.sizer.margin = 12;
   dialog.sizer.spacing = 8;
   dialog.sizer.add(text);
   dialog.sizer.add(photos);
   dialog.sizer.add(masks);
   dialog.sizer.add(code);
   dialog.sizer.add(buttons);
   dialog.adjustToContents();
   dialog.setFixedSize();
   dialog.execute();
   if (!action) return;

   // The private binding key never appears in the companion's session files.
   // A snapshot is always disconnected; mtime is not a live heartbeat.
   function commit(state) {
      File.writeTextFile(cursor,JSON.stringify(state));
      File.writeTextFile(dir + "/heartbeat.json",JSON.stringify({
         version:1, source:"snapshot", instance:slot, pid:pid, state:"disconnected",
         count:state.count, missed:state.missed, stopped:state.stopped, capturedAt:new Date().toISOString()
      }));
   }
   if (action === "stop") {
      if (!bound) return;
      last.stopped = true;
      commit(last);
      console.writeln("PI Moniter　已停止手动绑定　" + session);
      return;
   }
   var now = active();
   if (!matches || !now || view.isNull || now.uniqueId !== view.uniqueId || now.id !== view.id ||
       (bound && (last.uid !== now.uniqueId || last.viewId !== now.id))) throw Error("view");
   if (!bound) {
      if (File.directoryExists(dir)) throw Error("collision");
      File.createDirectory(dir,true);
      last = { version:1, started:started, session:session, uid:now.uniqueId, viewId:now.id,
         count:0, missed:0, stopped:false, more:false };
   }
   if (!File.directoryExists(dir)) throw Error("session");
   function filename(seq) { return dir + "/e" + ("00000000" + seq).slice(-8) + ".json"; }
   function page(seq) {
      var entry = JSON.parse(File.readTextFile(filename(seq)));
      if (entry.version !== 1 || entry.track !== 1 || entry.seq !== seq ||
          entry.viewId !== last.viewId || !entry.ok || entry.closed) throw Error("page");
      return entry;
   }
   if (last.count) page(last.count);
   // Recover one committed event if PI exited between File.move and commit.
   if (last.count < 99999999 && File.exists(filename(last.count + 1))) {
      last.more = page(last.count + 1).hasMore === true;
      ++last.count;
      commit(last);
   }
   if (last.count >= 99999999) throw Error("capacity");
   last.photos = photos.checked;
   last.masks = masks.checked;
   last.code = code.checked;
   var seq = last.count + 1;
   var reason = !last.count ? "bound" : last.more ? "more" : "updated";
   var event;
   try {
      var result = snapshotPI(dir,seq,1,now.id,last.count,reason,last.photos,last.masks,last.code);
      if (!result || !File.exists(filename(seq))) throw Error("capture");
      event = page(seq);
   } catch (_) {
      if (last.count) { ++last.missed; commit(last); }
      throw Error("capture");
   }
   last.count = seq;
   last.more = event.hasMore === true;
   commit(last);
   console.writeln("PI Moniter　" + session + "　第 " + seq + " 页　" +
      (event.baseline ? "基线已保存" : "本页 " + event.steps.length + " 个步骤") +
      (last.more ? "。还有历史步骤，请再次运行脚本保存下一页。" : "。"));
}

try {
   runPIHistorySnapshot();
} catch (error) {
   (new MessageBox("未能保存本次快照。请核对主视图、私有会话目录及写入权限。已提交的历史文件不会被覆盖。",
                   "PI Moniter",StdIcon.Error,StdButton.Ok)).execute();
}
