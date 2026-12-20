cmake_minimum_required(VERSION 3.21)
project(LaunchCheck LANGUAGES CXX)
add_executable(launch-check launch-check.cpp ../src/LocalDashboard.cpp)
target_compile_features(launch-check PRIVATE cxx_std_20)
target_compile_definitions(launch-check PRIVATE UNICODE _UNICODE)
set_target_properties(launch-check PROPERTIES RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_BINARY_DIR}/offline test's package")
if(NOT DEFINED ENV{PI_MONITER_TEST_PAYLOAD})
  message(FATAL_ERROR "Set PI_MONITER_TEST_PAYLOAD to the staged Dashboard payload directory")
endif()
add_custom_command(TARGET launch-check POST_BUILD
  COMMAND "${CMAKE_COMMAND}" -E copy_directory "$ENV{PI_MONITER_TEST_PAYLOAD}" "$<TARGET_FILE_DIR:launch-check>"
  VERBATIM)
