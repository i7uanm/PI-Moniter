#engine v8

#include "../src/collector.js"
#include "../src/snapshot.js"
#include "../src/process-log.jsh"

var smokeRoot=File.fullPath(File.extractDrive(#__FILE__)+File.extractDirectory(#__FILE__)+"/../output/smoke").replace(/\\/g,"/");
#include "smoke-impl.js"
