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
  "attachment-files.js": "44f12e633751d6b6c19fc2c3be231f2930b8a7ec",
  "attachments.js": "02b18bd6850a0e6d0b4b3d83b3693920f73aa4d9",
  "brand.css": "4f5a57e35f9658580a8ad3e7cb3a5d9b68b2c4e5",
  "build/installer.nsh": "b358d60a64a8057110e3fbbc9f042ec6ce2e254f",
  "capture-preload.js": "0746bab7a6a11a910fc3a3ad49aa07262d29ef06",
  "capture.css": "0f46aa2e0854005a674d6988450878254a24ce1f",
  "capture.html": "639a6fcd8e60a22cc5190fe5e8b2695aaf3cb57e",
  "capture.js": "50e98ca986bd22a921a7d9d35f9ec7b060a1b50e",
  "cipher-db.js": "aa0ffcda1cdf305abc20db787409adb3d66b4300",
  "content-policy.js": "a641a7dabb9426d4b5e4cbc338279785d70f5930",
  "corner-resize.js": "a84b246478a2300fe50e3e8b5dc69638ee9c8ba2",
  "docx-import.js": "0219dcb5d285510dcc99d88e3ad5b729f945fe6f",
  "drafts.js": "9dd791e2a5f39f02c6cfb9d3b6258f02fbb69c04",
  "features.css": "0c80c42c0268f667f80f6095b33ddf15ad6cf8db",
  "html-content.js": "2b02ed8e09deb0d79b36f57ceef05476e0f77f30",
  "i18n.js": "4b8552ce791766de31622e631521090178798a12",
  "index.html": "14a9ac66650cc4b1803827592d1704a5675034ea",
  "ipc-contract.js": "37a79a7b84e73ff41fab824e163c7ce0cb1d4585",
  "main.js": "1c931c477efc95c3a2de025ff592d06c0b398d5a",
  "native/binding.gyp": "f0f07a23ef8ff3dd71a537a440662c45cc5e4fa4",
  "native/cipher.cc": "b0ea7970d77068d0446f505853e793408104f010",
  "package-lock.json": "cffb5041c49fce88378373b306c0609fd5ab9777",
  "package.json": "0f3b66fa6fb34eeb2f3637a31704ae6d9469ef0d",
  "preload.js": "856c4ae6b69be6808d0576e6aa80b8fc5df45356",
  "preview-api.js": "c4aaf21bf65c3e247bfe996362199c67572df7c4",
  "project-files.js": "c7cbaa13f9079b1a565a7ab3974e27777ab46525",
  "project-maintenance.js": "aa6e7c4ac4b5344b76619794fb04c61957fe0501",
  "recovery.js": "4eb07b5b80ba09a58c8255832fe150c1920fc6f6",
  "renderer.js": "394f33932ca2bcd3eeaa9d2522df4eff1677bffc",
  "scripts/build-sqlcipher.ps1": "2d5baa0d2c33357c5d870b810fbed552cd1c1e36",
  "scripts/build-windows.js": "ab770c136969a506150f5ea78601b3ed5930e924",
  "scripts/prepare-windows-icon.py": "e7dc6a206dbbaf8b1ec28993ed3f62fcce7e63be",
  "search.js": "8b1cee802e1b90f1d10d6f09e2b000292f539dac",
  "settings.js": "07b1819cdf8201dbf00154f972a63a1599714178",
  "storage-v3.js": "0ecb356080c228eebcf47de71cb01d4041cdf5ff",
  "styles.css": "22672f39608b635a6f0f722028bec113d83c4674",
  "undo-buffer.js": "c1062757ee8526cc8cbaa7f04198811dc24468e2",
  "v3-services.js": "31e6234ef0d45d97eaa7597955561827d3ca1842",
  "window-shape.js": "5a055f416c6c138c52875820c302583ae515e33e",
  "windows-shell.css": "336367c66029be0255d91f8a77c1181c1141f42c"
};
const reviewedSources=Object.freeze(approved);
function verifyReviewedSources(message='Source must be reviewed before changing'){
 for(const [file,sha] of Object.entries(reviewedSources)){
  const actual=execFileSync('git',['hash-object','--path='+file,file],{cwd:root,encoding:'utf8'}).trim();
  assert.equal(actual,sha,message+': '+file);
 }
}
if(require.main===module){
 verifyReviewedSources();
 console.log('PASS approved application, artwork, native and packaging inputs');
}
module.exports={reviewedSources,verifyReviewedSources};
