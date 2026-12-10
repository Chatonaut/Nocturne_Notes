'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {newProjectV3,ProjectStoreV3}=require('../storage-v3');

const volume=process.argv[2];
assert.ok(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_TEMP);
assert.match(volume,/^[A-Z]:\\$/i);
assert.notEqual(path.parse(process.env.RUNNER_TEMP).root.toUpperCase(),volume.toUpperCase());
const fixture=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP,'nocturne-exfat-source-'));
const source=path.join(fixture,'source.ns'),existing=path.join(volume,'existing.ns');
const newFile=path.join(volume,'new.ns'),copy=path.join(volume,'copy.ns');
const expectedFailure=/не поддерживает безопасное создание/;
let store;
try{
 newProjectV3(source,[{title:'Synthetic note',html:'<p>Original</p>'}]);
 const original=fs.readFileSync(source);
 fs.copyFileSync(source,existing,fs.constants.COPYFILE_EXCL);
 store=new ProjectStoreV3(existing);
 assert.equal(store.snapshot().notes[0].title,'Synthetic note');
 store.close();store=new ProjectStoreV3(source);
 assert.throws(()=>newProjectV3(newFile),expectedFailure);
 assert.throws(()=>store.copyTo(copy),expectedFailure);
 assert.equal(fs.existsSync(newFile),false);
 assert.equal(fs.existsSync(copy),false);
 assert.deepEqual(fs.readFileSync(source),original);
 assert.deepEqual(fs.readFileSync(existing),original);
 assert.ok(fs.readdirSync(volume).every(name=>!name.startsWith('.nocturne-')),'No partial staging directories should remain');
 console.log('PASS real exFAT project opens; create and copy fail closed without changing the original');
}finally{
 store?.close();
 fs.rmSync(source,{force:true});
 fs.rmdirSync(fixture);
}
