'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file));
const blob=bytes=>createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const approved={
 'index.html':'14a9ac66650cc4b1803827592d1704a5675034ea',
 'styles.css':'22672f39608b635a6f0f722028bec113d83c4674',
 'features.css':'0c80c42c0268f667f80f6095b33ddf15ad6cf8db',
 'brand.css':'4f5a57e35f9658580a8ad3e7cb3a5d9b68b2c4e5',
 'windows-shell.css':'336367c66029be0255d91f8a77c1181c1141f42c',
 'capture.css':'0f46aa2e0854005a674d6988450878254a24ce1f',
 'assets/nocturne-brand-mark.png':'18b91edf7b176d51d0dbafcc12804ab88b73923c',
 'assets/nocturne-notes-logo.png':'e722d7395c6386492abaf609a43c07f6ea3f164e'
};
for(const [file,sha] of Object.entries(approved))assert.equal(blob(read(file)),sha,'Unexpected design change: '+file);
const archive='reference/Nocturne-Notes-Approved-Preview-1.5.html';
if(fs.existsSync(path.join(root,archive)))assert.equal(blob(read(archive)),'a1ce8b34d02dedb962315fdff48b28ed16e024af');
const listed=require('../package.json').build.files;
for(const file of [...Object.keys(approved),'main.js','renderer.js','storage-v3.js','capture.js','preload.js'])assert.ok(listed.includes(file),file);
assert.ok(!listed.includes('storage.js'));
console.log('PASS reviewed 3.1 HTML, approved styles and assets, and current runtime resources');
