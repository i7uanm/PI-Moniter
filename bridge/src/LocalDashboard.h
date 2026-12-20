#pragma once
#include <string>
class DashboardChild {
   void* handle = nullptr;
public:
   DashboardChild() = default;
   DashboardChild(const DashboardChild&) = delete;
   DashboardChild& operator=(const DashboardChild&) = delete;
   ~DashboardChild();
   bool Running() const { return handle != nullptr; }
   bool Launch(bool open, int port, const std::string& session);
   int Poll(); // -1 pending, 0 success, positive exit code
};
