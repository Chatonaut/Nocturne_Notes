'use strict';
// Exact reviewed Windows payload inputs. Shared by the independent release builds.
const assert=require('node:assert/strict'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const approved={
  "assets/approved-logo-original.png": "6e07ee24204c63bb047360bbb91a54191982e97f",
  "assets/nocturne-brand-mark.png": "18b91edf7b176d51d0dbafcc12804ab88b73923c",
  "assets/nocturne-notes-logo.png": "e722d7395c6386492abaf609a43c07f6ea3f164e",
  "assets/nocturne-notes.ico": "4d66978dffb33a22bc8e7d6b143c3b8165fb232f",
  "brand.css": "4f5a57e35f9658580a8ad3e7cb3a5d9b68b2c4e5",
  "build/installer.nsh": "2be43bad6687b49d0248d779185a152c8028df4c",
  "capture-preload.js": "0746bab7a6a11a910fc3a3ad49aa07262d29ef06",
  "capture.css": "2a2c93c6713ef02db2b9508475f479bae148d81c",
  "capture.html": "f420c6f75242a9a69b3f5b3482ba0b1215b12f51",
  "capture.js": "b7b77988e32515daf3b994b8642404b514ad697c",
  "cipher-db.js": "aa0ffcda1cdf305abc20db787409adb3d66b4300",
  "content-policy.js": "870f55af01aa1eb2891774230b232c706ee31f4d",
  "corner-resize.js": "a84b246478a2300fe50e3e8b5dc69638ee9c8ba2",
  "docx-import.js": "0219dcb5d285510dcc99d88e3ad5b729f945fe6f",
  "drafts.js": "9dd791e2a5f39f02c6cfb9d3b6258f02fbb69c04",
  "features.css": "d1cec2b39b5767f29d7a3aae70918149e546bfa9",
  "html-content.js": "2b02ed8e09deb0d79b36f57ceef05476e0f77f30",
  "i18n.js": "b87dff23bb3081a877fc9df4802114b7dd09d673",
  "index.html": "5b6742a40c3724e8052844a21156ce55a58ba808",
  "ipc-contract.js": "3a682b2a08c5b0d613c2064b5d761c4618f7e7c1",
  "main.js": "bb9e2fe66021603c759d21ea208e339c1a327115",
  "native/binding.gyp": "f0f07a23ef8ff3dd71a537a440662c45cc5e4fa4",
  "native/cipher.cc": "b0ea7970d77068d0446f505853e793408104f010",
  "package-lock.json": "189b29aaeaae5016056c414aec30bfa07a80496b",
  "package.json": "79179aae405836dff8f4e058c71ba47f99e8c58c",
  "preload.js": "237fe0cea65a16671719f473fbfc33ceff7fb70e",
  "preview-api.js": "c4aaf21bf65c3e247bfe996362199c67572df7c4",
  "project-files.js": "b3da1bb054137f4e5e650cd9745bdbb0d6fd8691",
  "recovery.js": "aeb786bbf5d3506141a88ae920b4b3d8e0f9ac40",
  "renderer.js": "434b072d359a38c4332cecc614871d67a41d917a",
  "scripts/build-sqlcipher.ps1": "2d5baa0d2c33357c5d870b810fbed552cd1c1e36",
  "scripts/prepare-windows-icon.py": "e7dc6a206dbbaf8b1ec28993ed3f62fcce7e63be",
  "search.js": "8b1cee802e1b90f1d10d6f09e2b000292f539dac",
  "settings.js": "3b8ff807bda50c96442366a351f2397ea2ae9021",
  "storage-v3.js": "f580039e1908c06c80ae64fa1df67c018839046e",
  "styles.css": "d65d7069520ed7d028f78c8dbb1c314f25bcb767",
  "undo-buffer.js": "c1062757ee8526cc8cbaa7f04198811dc24468e2",
  "v3-services.js": "961ca76902ffd0e0482ea6911d67ffc8feb702d3",
  "window-shape.js": "5a055f416c6c138c52875820c302583ae515e33e",
  "windows-shell.css": "9da091bcc11f7b12049f331326b96e9fdce63f15"
};
for(const [file,sha] of Object.entries(approved)){
 const actual=execFileSync('git',['hash-object','--path='+file,file],{cwd:root,encoding:'utf8'}).trim();
 assert.equal(actual,sha,'Source must be reviewed before changing '+file);
}
console.log('PASS approved application, artwork, native and packaging inputs');
