'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {NtExecutable,NtExecutableResource,Resource}=require('resedit');
const manifest=require('../package.json');
const editor=require('app-builder-lib/out/util/resEdit');
const editWindowsResources=editor.editWindowsResources;

// electron-builder preserves the FileVersion string, but its pinned resource
// editor pads ProductVersion. Correct the display string before signIf(),
// leaving VS_FIXEDFILEINFO and the NSIS-generated version data intact.
editor.editWindowsResources=async options=>{
 await editWindowsResources(options);
 if(path.basename(options.file)!==`${manifest.productName}.exe`)return;
 assert.equal(options.productVersion,manifest.version);
 const executable=NtExecutable.from(await fs.readFile(options.file));
 const resources=NtExecutableResource.from(executable);
 const versions=Resource.VersionInfo.fromEntries(resources.entries);
 assert.equal(versions.length,1,'Expected exactly one version resource');
 const [version]=versions;
 for(const translation of version.getAllLanguagesForStringValues()){
  version.setStringValues(translation,{ProductVersion:manifest.version});
 }
 version.outputToResourceEntries(resources.entries);
 resources.outputResource(executable);
 await fs.writeFile(options.file,Buffer.from(executable.generate()));
};

const {build,Platform,Arch}=require('electron-builder');
const args=process.argv.slice(2);
assert.ok(args.length===0||(args.length===1&&args[0]==='--portable-only'),'Unknown Windows build mode');
const formats=args.length?['portable']:['nsis','portable'];
build({targets:Platform.WINDOWS.createTarget(formats,Arch.x64),publish:'never'}).catch(error=>{
 console.error(error);process.exitCode=1;
});
