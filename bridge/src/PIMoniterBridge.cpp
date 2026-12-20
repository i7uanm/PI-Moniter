// PI Moniter Bridge for Windows. There is no network client, command inbox,
// editor or dynamic code supplied by the host PC in this module.
#include <chrono>
#include <map>
#include <memory>
#include <deque>
#include <pcl/MetaModule.h>
#include <pcl/MetaProcess.h>
#include <pcl/MetaParameter.h>
#include <pcl/ProcessImplementation.h>
#include <pcl/ProcessInterface.h>
#include <pcl/ImageWindow.h>
#include <pcl/View.h>
#include <pcl/Timer.h>
#include <pcl/Sizer.h>
#include <pcl/Label.h>
#include <pcl/SpinBox.h>
#ifndef PI_BRIDGE_ONLY
#include "LocalDashboard.h"
#endif
#include <pcl/CheckBox.h>
#include <pcl/PushButton.h>
#include <pcl/Variant.h>
#include <pcl/File.h>
#include "CollectorJS.h"

namespace pcl {
namespace {
class BridgeModule final : public MetaModule {
public:
   const char* Version() const override { return PCL_MODULE_VERSION( 1, 2, 0, 1, eng ); }
   IsoString Name() const override { return "PIMoniterBridge"; }
   String Description() const override { return "Read-only PixInsight history capture for PI Moniter"; }
   String Company() const override { return String(); }
   String Author() const override { return "PI Moniter"; }
   String TradeMarks() const override { return String(); }
   String Copyright() const override { return "Copyright (c) 2026 PI Moniter"; }
   String OriginalFileName() const override { return "PIMoniterBridge-pxm.dll"; }
   void GetReleaseDate( int& y, int& m, int& d ) const override { y=2026; m=12; d=20; }
};
// PI persists a process instance for each open panel when saving projects.
// Only the three checkboxes travel with a project. A restored panel never
// resumes recording and never inherits a session, image binding or path.
class CaptureOption final : public MetaBoolean {
   IsoString id;
   bool initial;
public:
   CaptureOption(MetaProcess* p,const char* key,bool value) : MetaBoolean(p),id(key),initial(value) {}
   IsoString Id() const override {return id;}
   bool DefaultValue() const override {return initial;}
};
CaptureOption* optNew=nullptr;
CaptureOption* optPictures=nullptr;
CaptureOption* optMasks=nullptr;
class BridgeInstance final : public ProcessImplementation {
public:
   pcl_bool includeNew=false,pictures=true,masks=true;
   explicit BridgeInstance( const MetaProcess* m ) : ProcessImplementation(m) {}
   BridgeInstance( const BridgeInstance& x ) : ProcessImplementation(x) {Assign(x);}
   void Assign( const ProcessImplementation& other ) override {
      if (const auto* x=dynamic_cast<const BridgeInstance*>(&other)) {
         includeNew=x->includeNew;pictures=x->pictures;masks=x->masks;
      }
   }
   void* LockParameter(const MetaParameter* p,size_type) override {
      if(p==optNew)return &includeNew;
      if(p==optPictures)return &pictures;
      if(p==optMasks)return &masks;
      return nullptr;
   }
   bool IsHistoryUpdater(const View&) const override {return false;}
   bool CanExecuteOn( const View&, String& reason ) const override {
      reason="This monitoring panel does not process views."; return false;
   }
   bool CanExecuteGlobal( String& reason ) const override {
      reason="Use the PI Moniter Bridge panel to start recording."; return false;
   }
};
ProcessInterface* panel=nullptr;
MetaProcess* process=nullptr;
class BridgeProcess final : public MetaProcess {
public:
   BridgeProcess(){
      optNew=new CaptureOption(this,"includeNewViews",false);
      optPictures=new CaptureOption(this,"includeThumbnails",true);
      optMasks=new CaptureOption(this,"includeMaskSnapshots",true);
   }
   IsoString Id() const override {return "PIMoniterBridge";}
   IsoString Category() const override {return "Utilities";}
   uint32 Version() const override {return 0x120;}
   String Description() const override {
      return "<html><p><b>PI Moniter Bridge</b> records PixInsight history and mask state for selected main views.</p>"
             "<p>Select a main view and click <b>Start</b> before processing. Use <b>Add active view</b> for other open images. "
             "Enable new views to follow outputs created later. <b>Stop</b> finishes pending reads.</p>"
#ifdef PI_BRIDGE_ONLY
             "<p>Bridge Only writes local session files. No dashboard service is started.</p>"
#else
             "<p>Open Dashboard shows the workflow, parameters, source code and comparison viewer on this computer.</p>"
#endif
             "<p>Recording does not change image pixels. Source code can include paths and private comments.</p></html>";
   }
   String ScriptComment() const override {return "Read-only session recorder. Launch the interface and click Start with a main view active.";}
   IsoString IconImageSVG() const override {return PI_MONITER_ICON;}
   ProcessInterface* DefaultInterface() const override {return panel;}
   ProcessImplementation* Create() const override {return new BridgeInstance(this);}
   ProcessImplementation* Clone(const ProcessImplementation& p) const override {
      auto i=dynamic_cast<const BridgeInstance*>(&p);
      return i?new BridgeInstance(*i):nullptr;
   }
   bool NeedsValidation() const override {return false;}
   bool CanProcessGlobal() const override {return true;}
};

static String Quote( String s ) {
   s.ReplaceString( String("\\"), String("\\\\") );
   s.ReplaceString( String("\""), String("\\\"") );
   s.ReplaceString( String("\n"), String("\\n") );
   s.ReplaceString( String("\r"), String("\\r") );
   return String("\"")+s+"\"";
}
using Clock=std::chrono::steady_clock;
class BridgePanel final : public ProcessInterface {
   struct UI {
      VerticalSizer layout;
      HorizontalSizer actions;
      Label state,session,explain,service;
#ifndef PI_BRIDGE_ONLY
      HorizontalSizer web;
      Label address;
      SpinBox port;
      PushButton open;
#endif
      CheckBox includeNew,pictures,masks,code;
      PushButton start,add,stop;
   };
   struct Track {
      View view;
      IsoString name;
      unsigned serial=0,previous=0,errors=0;
      bool queued=false,dead=false;
      String reason;
      Track( const View& v, unsigned n ):view(v),name(v.Id()),serial(n){}
   };
   std::unique_ptr<UI> gui;
   std::unique_ptr<Timer> timer;
   std::map<unsigned,Track> tracks;
   std::deque<unsigned> fifo;
   unsigned sequence=0,serial=0,errors=0;
   int instance=0,pid=0;
   String dir;
   bool recording=false,collecting=false,drain=false;
   Clock::time_point pulse;
   unsigned pulseFailures=0;
#ifndef PI_BRIDGE_ONLY
   std::unique_ptr<Timer> webTimer;
   DashboardChild watcher,opener;
#endif
   std::string sessionId;
#ifndef PI_BRIDGE_ONLY
   bool needsSync=false;
   static int Port(){
      int p=0;
      try{
         auto file=File::HomeDirectory()+"/.pi-moniter/local/port.txt";
         if(File::Exists(file)&&File::ReadTextFile(file).Trimmed().TryToInt(p,10)&&p>=1024&&p<=65535)return p;
      }catch(...){}
      return 8796;
   }
   void CompanionError(int code){
      gui->service.SetText(code==12?"Port busy. Stop, change port and open to retry.":"Web sync failed. Capture retained. Open to retry.");
   }
   void Connect(){
      if(watcher.Running()||sessionId.empty())return;
      needsSync=true;
      if(!watcher.Launch(false,gui->port.Value(),sessionId)){
         gui->service.SetText("Cannot launch helper. Check the installed bundle.");
         return;
      }
      gui->service.SetText("Starting local service and sync...");
      webTimer->Start();Update();
   }
   void Dashboard(){
      if(opener.Running())return;
      if(needsSync&&!watcher.Running())Connect();
      if(!opener.Launch(true,gui->port.Value(),sessionId)){
         gui->service.SetText("Cannot launch helper. Check the installed bundle.");
         return;
      }
      if(!watcher.Running())gui->service.SetText("Opening local dashboard...");
      webTimer->Start();Update();
   }
   void WebTick(Timer&){
      if(collecting)return;
      try{
         if(opener.Running()){
            int rc=opener.Poll();
            if(rc>0)CompanionError(rc);
            else if(!rc&&!watcher.Running())gui->service.SetText("Dashboard opened on this computer.");
         }
         if(watcher.Running()){
            int rc=watcher.Poll();
            if(rc>=0){
               needsSync=rc!=0||recording;
               if(needsSync)CompanionError(rc);
               else gui->service.SetText("Sync complete. Dashboard available locally.");
            }else{
               auto file=dir+"/.sync.txt";
               if(File::Exists(file)){
                  int n=0;
                  if(File::ReadTextFile(file).TryToInt(n,10)&&n>=0)
                     gui->service.SetText(String("Local sync  |  Confirmed snapshots: ")+String(n));
                  else gui->service.SetText("Reconnecting to local service...");
               }
            }
         }
      }catch(...){gui->service.SetText("Waiting for the local sync status...");}
      gui->open.Enable(!opener.Running());
      gui->port.Enable(!recording&&!watcher.Running()&&!opener.Running());
      gui->start.Enable(!recording&&!watcher.Running()&&!opener.Running());
      if(!watcher.Running()&&!opener.Running())webTimer->Stop();
   }

#endif
   void Update() {
      if(!gui)return;
#ifndef PI_BRIDGE_ONLY
      gui->start.Enable(!recording&&!watcher.Running()&&!opener.Running());
      gui->port.Enable(!recording&&!watcher.Running()&&!opener.Running());
      gui->open.Enable(!opener.Running());
#else
      gui->start.Enable(!recording);
#endif
      gui->code.Enable(!recording);
      gui->add.Enable(recording&&!drain);
      gui->stop.Enable(recording);
      gui->includeNew.Enable(!recording);
      gui->pictures.Enable(!recording);
      gui->masks.Enable(!recording);
      gui->state.SetText(String(drain?"Finishing (Stop again to cancel pending reads)":recording?(tracks.empty()?"Recording - add a view":"Recording"):"Stopped")
         +"  |  Views "+String(unsigned(tracks.size()))+"  |  Snapshots "+String(sequence)
         +"  |  Missed "+String(errors));
   }
   void Pulse(bool stopped=false){
      if(dir.IsEmpty())return;
      String body=String("{\"version\":1,\"instance\":")+String(instance)+",\"pid\":"+String(pid)
         +",\"state\":"+(stopped?"\"disconnected\"":"\"connected\"")
         +",\"count\":"+String(sequence)+",\"missed\":"+String(errors)+"}";
      try {
         File::WriteTextFile(dir+"/heartbeat.json",body.ToUTF8());
         pulseFailures=0;
         pulse=Clock::now();
      } catch(...) {
         // A reader can briefly hold this file on Windows. Retry on idle ticks.
         if(stopped||!sequence||++pulseFailures>=5)throw;
      }
   }
   Track* Find(const View& v){
      if(!recording)return nullptr;
      for(auto& pair:tracks)if(!pair.second.dead&&pair.second.view==v)return &pair.second;
      return nullptr;
   }
   void Queue(Track& t,String reason){
      // Several notifications for the same view collapse into one incremental read.
      if(!t.queued){
         t.queued=true; t.reason=reason;
         fifo.push_back(t.serial);
      }else if(t.dead)t.reason="closed";
   }
   void TrackView(const View& v,const char* reason){
      if(v.IsNull()||!v.IsMainView()||Find(v))return;
      ++serial;
      Queue(tracks.try_emplace(serial,v,serial).first->second,reason);
   }
   void Active(){
      ImageWindow w=ImageWindow::ActiveWindow();
      if(w.IsNull()){gui->state.SetText("Select an image first.");return;}
      TrackView(w.MainView(),"bound");
      Update();
   }
   void Start(){
      if(recording||collecting)return;
      if(ImageWindow::ActiveWindow().IsNull()){gui->state.SetText("Select an image first.");return;}
      instance=Module->EvaluateScript("CoreApplication.instance","JavaScript").ToInt();
      pid=Module->EvaluateScript("CoreApplication.pid","JavaScript").ToInt();
      if(instance<1||instance>256||pid<1){gui->state.SetText("Cannot resolve the PI instance.");return;}
      const auto ms=std::chrono::duration_cast<std::chrono::milliseconds>(
         std::chrono::system_clock::now().time_since_epoch()).count();
      String name=String("pi-")+String(instance)+"-"+String(pid)+"-"+String(int64(ms));
      dir=File::HomeDirectory()+"/.pi-moniter/capture/"+name;
      if(File::DirectoryExists(dir)){gui->state.SetText("Session already exists.");return;}
      File::CreateDirectory(dir,true);
      if(!timer){
         timer.reset(new Timer);
         timer->SetInterval(0.35);timer->SetPeriodic(true);
         timer->OnTimer((Timer::timer_event_handler)&BridgePanel::Tick,*this);
      }
      serial=sequence=errors=pulseFailures=0;
      tracks.clear();fifo.clear();drain=false;recording=true;
      gui->session.SetText("Session: "+name);
      sessionId=name.ToUTF8().c_str();
      Pulse();Active();timer->Start();
      Tick(*timer); // Record baseline before the user can launch a manual process.
#ifndef PI_BRIDGE_ONLY
      if(recording)Connect();
#endif
   }
   void Stop(){
      if(!recording)return;
      if(timer)timer->Stop();
      recording=false;drain=false;
      errors+=unsigned(fifo.size());fifo.clear();
      tracks.clear();Update();
      try{Pulse(true);}catch(...){gui->state.SetText("Stopped. Unable to save last heartbeat.");}
   }
   void Click(Button& b,bool){
      if(collecting)return;
      try{
#ifndef PI_BRIDGE_ONLY
         if(b==gui->open){Dashboard();return;}
#endif
         if(b==gui->start)Start();
         else if(b==gui->add && recording){Active();Tick(*timer);}
         else if(b==gui->stop){
            if(!drain&&!fifo.empty()){drain=true;Update();}
            else Stop();
         }
      }catch(...){Stop();gui->state.SetText("Cannot start capture. Check the local capture folder.");}
   }
   void Changed(const View& v,const char* reason){
      if(!recording||drain)return;
      if(Track* t=Find(v))Queue(*t,reason);
   }
   void Tick(Timer&){
      if(!recording||collecting)return;
      collecting=true;
      try{
         if(Clock::now()-pulse>=std::chrono::seconds(4))Pulse();
         if(!fifo.empty()){
            const unsigned id=fifo.front();fifo.pop_front();
            Track& t=tracks.at(id);
            t.queued=false;
            if(!t.dead && t.view.IsNull()){t.dead=true;t.reason="closed";}
            if(!t.dead && !t.view.CanRead()){
               Queue(t,t.reason);
            }else{
               // Never read the target inside a notification. This code is
               // evaluated only on the PI root thread, once per idle tick.
               unsigned seq=sequence+1;
               String base=dir+"/e"+String().Format("%08u",seq);
               String script=String("(function(){\n")+String::UTF8ToUTF16(PI_MONITER_JS)
                  +"\nreturn snapshotPI("+Quote(dir)+","+String(seq)+","+String(id)+","
                  +Quote(String(t.name))+","+String(t.previous)+","+Quote(t.reason)+","
                  +(gui->pictures.IsChecked()?"true":"false")+","
                  +(gui->masks.IsChecked()?"true":"false")+","
                  +(gui->code.IsChecked()?"true":"false")+");})()";
               int result=0;
               try{result=Module->EvaluateScript(script,"JavaScript").ToInt();}catch(...){}
               if(File::Exists(base+".json")){
                  t.previous=seq;sequence=seq;t.errors=0;
                  if(t.dead)tracks.erase(id);
                  else if(result==2)Queue(t,"more");
               }else if(++t.errors<=3){
                  Queue(t,t.reason);
               }else{
                  ++errors;t.errors=0;
                  if(t.dead)tracks.erase(id);
               }
               Pulse();Update();
            }
         }
         if(drain&&fifo.empty())Stop();
      }catch(...){
         bool heartbeatFailed=pulseFailures>=5;
         ++errors;Stop();gui->state.SetText(heartbeatFailed ? "Stopped: could not write the session heartbeat." : "Stopped: check the selected view and local session folder.");
      }
      collecting=false;
   }
public:
   ~BridgePanel() override {
#ifndef PI_BRIDGE_ONLY
      if(webTimer)try{webTimer->Stop();}catch(...){}
#endif
      if(timer&&recording)try{timer->Stop();Pulse(true);}catch(...){}
   }
   IsoString Id() const override { return "PIMoniterBridge"; }
   MetaProcess* Process() const override { return process; }
   ProcessImplementation* NewProcess() const override {
      auto* x=new BridgeInstance(process);
      if(gui){
         x->includeNew=gui->includeNew.IsChecked();
         x->pictures=gui->pictures.IsChecked();
         x->masks=gui->masks.IsChecked();
      }
      return x;
   }
   bool ImportProcess(const ProcessImplementation& instance) override {
      const auto* x=dynamic_cast<const BridgeInstance*>(&instance);
      if(!x||!gui||recording)return false;
      gui->includeNew.SetChecked(x->includeNew);
      gui->pictures.SetChecked(x->pictures);
      gui->masks.SetChecked(x->masks);
      Update();
      return true;
   }
   InterfaceFeatures Features() const override { return InterfaceFeature::None; }
   IsoString IconImageSVG() const override { return PI_MONITER_ICON; }
   bool WantsImageNotifications() const override {return true;}
   bool WantsMaskNotifications() const override {return true;}
   void ImageCreated(const View& v) override {
      if(recording&&!drain&&gui->includeNew.IsChecked())TrackView(v,"created");
   }
   void ImageUpdated(const View& v) override {Changed(v,"updated");}
   void ImageRenamed(const View& v) override {
      if(Track* t=Find(v)){t->name=v.Id();Queue(*t,"renamed");}
   }
   void ImageDeleted(const View& v) override {
      if(Track* t=Find(v)){t->dead=true;Queue(*t,"closed");}
   }
   void MaskUpdated(const View& v) override {Changed(v,"mask");}
   void MaskEnabled(const View& v) override {Changed(v,"mask");}
   void MaskDisabled(const View& v) override {Changed(v,"mask");}
   bool Launch(const MetaProcess& m,const ProcessImplementation*,bool& dynamic,unsigned&) override {
      dynamic=false;
      if(!gui){
         gui.reset(new UI);
         SetWindowTitle("PI Moniter Bridge");
         gui->session.SetText("Session: none");
#ifndef PI_BRIDGE_ONLY
         gui->explain.SetText("Bridge + Dashboard   |   Record selected views and sync locally.");
         webTimer.reset(new Timer);
         webTimer->SetInterval(0.75);webTimer->SetPeriodic(true);
         webTimer->OnTimer((Timer::timer_event_handler)&BridgePanel::WebTick,*this);
         gui->service.SetText("Open the dashboard to browse saved sessions.");
         gui->address.SetText("http://127.0.0.1 :");
         gui->port.SetRange(1024,65535);gui->port.SetValue(Port());
         gui->port.SetScaledMinWidth(85);
         gui->open.SetText("Open Dashboard");
         gui->open.OnClick((Button::click_event_handler)&BridgePanel::Click,*this);
         gui->web.SetSpacing(5);
         gui->web.Add(gui->address);gui->web.Add(gui->port);
         gui->web.AddStretch();gui->web.Add(gui->open);
#else
         gui->explain.SetText("Bridge Only   |   Record selected views to local session files.");
         gui->service.SetText("Output: ~/.pi-moniter/capture/<session>/");
#endif
         gui->includeNew.SetText("Also capture newly created main views in this PI instance");
         gui->pictures.SetText("Include image thumbnails");
         gui->pictures.SetChecked(true);
         gui->masks.SetText("Include attached mask snapshots");
         gui->masks.SetChecked(true);
         gui->code.SetText("Save full process and script code (may include local paths)");
         gui->code.SetChecked(true);
         gui->start.SetText("Start");
         gui->add.SetText("Add active view");
         gui->stop.SetText("Stop");
         gui->actions.SetSpacing(6);
         for(PushButton* b:{&gui->start,&gui->add,&gui->stop}){
            b->OnClick((Button::click_event_handler)&BridgePanel::Click,*this);
            gui->actions.Add(*b);
         }
         gui->start.SetToolTip("<p>Capture a baseline for the active main view. Only subsequent processing is recorded.</p>");
         gui->add.SetToolTip("<p>Track another open main view in this session. Select the image in PixInsight first.</p>");
         gui->stop.SetToolTip("<p>Finish queued reads and end the session. A second click discards pending reads.</p>");
         gui->includeNew.SetToolTip("<p>Follow new main views in this PixInsight instance. Existing views must be added individually.</p>");
         gui->pictures.SetToolTip("<p>Save a preview of the current output where available. A preview does not replace the original image.</p>");
         gui->masks.SetToolTip("<p>Save a thumbnail of the attached mask. Current masks may differ from historical masks.</p>");
         gui->code.SetToolTip("<p>Store process instance source and available script text. Disable this before processing sensitive data.</p>");
#ifndef PI_BRIDGE_ONLY
         gui->open.SetToolTip("<p>Open the local dashboard in your browser. Recording is optional.</p>");
         gui->port.SetToolTip("<p>Use an available local port from 1024 to 65535. The server listens on IPv4 loopback only.</p>");
#endif
         gui->layout.SetMargin(12);gui->layout.SetSpacing(8);
         gui->layout.Add(gui->explain);
         gui->layout.Add(gui->includeNew);
         gui->layout.Add(gui->pictures);
         gui->layout.Add(gui->masks);
         gui->layout.Add(gui->code);
         gui->layout.AddSpacing(4);
#ifndef PI_BRIDGE_ONLY
         gui->layout.Add(gui->web);
#endif
         gui->layout.Add(gui->service);
         gui->layout.AddSpacing(4);
         gui->layout.Add(gui->session);
         gui->layout.Add(gui->state);
         gui->layout.Add(gui->actions);
         SetScaledMinWidth(458);SetSizer(gui->layout);Update();AdjustToContents();SetFixedHeight();
      }
      return &m==process;
   }
};
} // namespace
} // namespace pcl

PCL_MODULE_EXPORT int InstallPixInsightModule(int mode){
   new pcl::BridgeModule;
   if(mode==pcl::InstallMode::FullInstall){
      pcl::process=new pcl::BridgeProcess;
      pcl::panel=new pcl::BridgePanel;
   }
   return 0;
}
