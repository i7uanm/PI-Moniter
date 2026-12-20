#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <filesystem>
#include "LocalDashboard.h"

DashboardChild::~DashboardChild(){
   // Releasing the handle does not interrupt a final outbox flush.
   if(handle)CloseHandle(handle);
}
int DashboardChild::Poll(){
   if(!handle)return 0;
   DWORD code=13;
   if(GetExitCodeProcess(handle,&code)&&code==STILL_ACTIVE)return -1;
   CloseHandle(handle);
   handle=nullptr;
   return int(code);
}
bool DashboardChild::Launch(bool open,int port,const std::string& session){
   if(handle||port<1024||port>65535||session.find_first_not_of("pi-0123456789")!=std::string::npos)
      return false;
   try {
      // Resolve only the bundled sibling runtime. No search path or shell.
      HMODULE module=nullptr;
      static const int marker=0;
      if(!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS|GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                            reinterpret_cast<LPCWSTR>(&marker),&module))return false;
      wchar_t file[32768];
      DWORD n=GetModuleFileNameW(module,file,32768);
      if(!n||n>=32768)return false;
      const auto dir=std::filesystem::path(file).parent_path();
      const auto exe=(dir/L"runtime"/L"node.exe").wstring();
      const auto script=(dir/L"app"/L"bridge"/L"companion.mjs").wstring();
      if(!std::filesystem::is_regular_file(script))return false;
      std::wstring cmd=L"\""+exe+L"\" --no-warnings \""+script+L"\" "+
         (open?L"open ":L"watch ")+std::to_wstring(port);
      if(!session.empty())cmd+=L" "+std::wstring(session.begin(),session.end());
      STARTUPINFOW si={};si.cb=sizeof(si);
      si.dwFlags=STARTF_USESHOWWINDOW;si.wShowWindow=SW_HIDE;
      PROCESS_INFORMATION child={};
      if(!CreateProcessW(exe.c_str(),cmd.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,
                         nullptr,dir.c_str(),&si,&child))return false;
      CloseHandle(child.hThread);
      handle=child.hProcess;
      return true;
   }catch(...){return false;}
}
