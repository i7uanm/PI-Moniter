cmake_minimum_required(VERSION 3.21)
project(PIMoniterBridge LANGUAGES CXX)

if(NOT WIN32 OR NOT MSVC OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "Build with Visual Studio 2022, x64 and the v143 toolset.")
endif()
set(CMAKE_CONFIGURATION_TYPES "Release" CACHE STRING "Match the PCL build" FORCE)
set(PCL_INCLUDE_DIR "C:/Program Files/PixInsight/include" CACHE PATH "Directory containing pcl/")
set(PCL_LIBRARY "${CMAKE_CURRENT_SOURCE_DIR}/output/pcl/PCL-pxi.lib" CACHE FILEPATH "Release x64 PCL static library")
if(NOT EXISTS "${PCL_INCLUDE_DIR}/pcl/MetaModule.h" OR NOT EXISTS "${PCL_LIBRARY}")
  message(FATAL_ERROR "Missing PCL SDK or library. Run build.ps1 to build the matching library.")
endif()

find_program(NODE_EXECUTABLE NAMES node REQUIRED)
set(collector "${CMAKE_CURRENT_BINARY_DIR}/CollectorJS.h")
add_custom_command(
  OUTPUT "${collector}"
  COMMAND "${NODE_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/embed.mjs" "${collector}"
  DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../public/mark.svg" "${CMAKE_CURRENT_SOURCE_DIR}/embed.mjs" "${CMAKE_CURRENT_SOURCE_DIR}/src/collector.js"
          "${CMAKE_CURRENT_SOURCE_DIR}/src/snapshot.js" "${CMAKE_CURRENT_SOURCE_DIR}/src/source.jsh"
  WORKING_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}"
  COMMENT "Embedding the read-only PixInsight collector"
  VERBATIM)

add_custom_target(collect DEPENDS "${collector}")
function(add_bridge target edition)
  add_library(${target} MODULE src/PIMoniterBridge.cpp ${ARGN})
  add_dependencies(${target} collect)
  target_include_directories(${target} PRIVATE "${PCL_INCLUDE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}")
  target_compile_features(${target} PRIVATE cxx_std_20)
  target_compile_definitions(${target} PRIVATE
    WIN32 WIN64 _WINDOWS UNICODE _UNICODE __PCL_WINDOWS __PCL_NO_WIN32_MINIMUM_VERSIONS
    __PCL_AVX2 __PCL_FMA _NDEBUG)
  target_compile_options(${target} PRIVATE /utf-8 /arch:AVX2 /Zc:__cplusplus /permissive- /bigobj /W3)
  target_link_libraries(${target} PRIVATE "${PCL_LIBRARY}" userenv)
  set_target_properties(${target} PROPERTIES
    MSVC_RUNTIME_LIBRARY "MultiThreadedDLL"
    PREFIX "" OUTPUT_NAME "PIMoniterBridge-pxm"
    RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/output/${edition}"
    LIBRARY_OUTPUT_DIRECTORY_RELEASE "${CMAKE_CURRENT_SOURCE_DIR}/output/${edition}")
endfunction()
add_bridge(PIMoniterBridge Dashboard src/LocalDashboard.cpp)
add_bridge(BridgeOnly BridgeOnly)
target_compile_definitions(BridgeOnly PRIVATE PI_BRIDGE_ONLY)
