'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {ProjectStoreV3,newProjectV3}=require('../storage-v3');
const {ProjectStore:ForeignStore,newProject:newForeignProject}=require('../reference/legacy-storage');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v3-native-'));
const key=crypto.randomBytes(32),wrong=crypto.randomBytes(32);
const marker='V3-NATIVE-SYNTHETIC-SECRET-'+crypto.randomUUID();
const noPlaintext=file=>{
 const bytes=fs.readFileSync(file);
 assert.notEqual(bytes.subarray(0,16).toString(),'SQLite format 3\0');
 assert.equal(bytes.includes(Buffer.from(marker)),false);
};
let store;
try{
 const protectedFile=path.join(root,'protected-v3.ns'),copy=path.join(root,'protected-copy.ns');
 newProjectV3(protectedFile,{password:key,notes:[{id:'n1',title:'Secret',html:'<p>'+marker+'</p>'},{id:'n2',title:'Second',html:'<p>Body</p>'}]});
 store=new ProjectStoreV3(protectedFile,key);
 assert.equal(store.encrypted,true);assert.equal(store.snapshot().notes.length,2);
 const folder=store.createFolder('Private'),tag=store.createTag('Sensitive');
 store.moveNote('n2',folder.id);store.setNoteTags('n2',[tag.id]);store.setPinned('n1',true);
 store.saveProtectedRecovery({id:'n2',title:'Secret recovery',html:'<p>'+marker+'</p>'});
 store.copyTo(copy);
 store.close();store=null;
 noPlaintext(protectedFile);noPlaintext(copy);
 assert.throws(()=>new ProjectStoreV3(protectedFile,wrong));
 store=new ProjectStoreV3(copy,key);
 assert.equal(store.snapshot().folders[0].name,'Private');
 assert.deepEqual(store.snapshot().notes.find(n=>n.id==='n2').tags,[tag.id]);
 assert.equal(store.hasProtectedRecovery(),true);
 assert.equal(store.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.ok(store.db.prepare('PRAGMA cipher_integrity_check').all().every(row=>Object.values(row).every(value=>value==='ok')));
 store.close();store=null;
 const raw=new DatabaseSync(protectedFile,{readOnly:true});
 try{assert.throws(()=>raw.prepare('SELECT * FROM notes').all());}finally{raw.close();}
 assert.throws(()=>new ForeignStore(protectedFile,key),/Nocturne Notes/);
 noPlaintext(protectedFile);
 const foreign=path.join(root,'other-format.ns');
 newForeignProject(foreign,[{title:'Existing note',html:'<p>Existing data</p>'}],key);
 const originalHash=crypto.createHash('sha256').update(fs.readFileSync(foreign)).digest('hex');
 assert.throws(()=>new ProjectStoreV3(foreign,key),e=>e.code==='ERR_NOCTURNE_FORMAT_MISMATCH');
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(foreign)).digest('hex'),originalHash);
 console.log('PASS SQLCipher storage: first-write encryption, folder/tag metadata, recovery copy, wrong-key and incompatible-format rejection');
}finally{store?.close();key.fill(0);wrong.fill(0);fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
