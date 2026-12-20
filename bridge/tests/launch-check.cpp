// Use the identical Windows launcher as the signed module in an isolated test.
#include "../src/LocalDashboard.h"
#include <chrono>
#include <thread>
#include <cstdlib>

int main(int argc, char** argv){
   if(argc!=4||std::string(argv[1])!="watch"||!std::getenv("PI_MONITER_LOCAL"))return 60;
   DashboardChild child;
   if(!child.Launch(false,std::stoi(argv[2]),argv[3]))return 61;
   for(int i=0;i<1500;i++){
      int rc=child.Poll();
      if(rc>=0)return rc;
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
   }
   return 62;
}
