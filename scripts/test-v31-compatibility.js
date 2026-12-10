'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {ProjectStoreV3}=require('../storage-v3');
const {RecoveryStore}=require('../recovery');

const legacyRoot=path.resolve(process.argv[2]);
const legacy=require(path.join(legacyRoot,'storage-v3.js'));
assert.equal(legacy.USER_VERSION,3);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v31-migration-'));
const key=crypto.randomBytes(32),wrong=crypto.randomBytes(32);
const rekey=crypto.randomBytes(32);
const stripMode=({readOnly:_mode,editGeneration:_generation,attachmentCount:_count,...note})=>note;
const payload=(id,title)=>({id,title,html:'<p>Preset <strong>test</strong></p>'});

function verify(protectedProject){
 const file=path.join(root,protectedProject?'encrypted.ns':'ordinary.ns');
 const dest=file+'.3.1.ns';
 const password=protectedProject?key:null;
 const recovery=new RecoveryStore(path.join(root,'recovery'));
 legacy.newProjectV3(file,{password,notes:[payload('active','Active'),payload('trash','In trash')]});
 let original=new legacy.ProjectStoreV3(file,password),source,copy,converted;
 try{
  const folder=original.createFolder('Folder 1');
  const tag=original.createTag('Тег');
  original.moveNote('active',folder.id);original.setNoteTags('active',[tag.id]);
  original.trashNote('trash');
  original.saveCaptureDraft({requestId:crypto.randomUUID(),revision:1,title:'Capture',body:'Pending draft'});
  if(protectedProject)original.saveProtectedRecovery(payload('active','Legacy draft'));
  else recovery.save(file,payload('active','Legacy draft'));
  const previous=original.snapshot(),previousTrash=original.listTrash(),capture=original.captureDraft();
  original.close();original=null;
  const before=fs.readFileSync(file);
  if(protectedProject)assert.throws(()=>new ProjectStoreV3(file,wrong),/пароль/);
  assert.throws(()=>new ProjectStoreV3(file,password),{code:'ERR_NOCTURNE_MIGRATION_REQUIRED'});
  source=new ProjectStoreV3(file,password,{migrationSource:true});
  const occupied=path.join(root,'already-exists.ns');fs.writeFileSync(occupied,'existing');
  assert.throws(()=>source.migrateTo(occupied,()=>{}),/другое имя/);
  assert.equal(fs.readFileSync(occupied,'utf8'),'existing');
  const unavailable=file+'.failed.ns',makeCopy=source.makeCopy.bind(source);
  source.makeCopy=tmp=>{
   makeCopy(tmp);
   throw Object.assign(new Error('Synthetic disk full during migration'),{code:'ENOSPC'});
  };
  try{
   assert.throws(()=>source.migrateTo(unavailable,()=>{}),{code:'ENOSPC'});
   assert.equal(fs.existsSync(unavailable),false);
   assert.deepEqual(fs.readFileSync(file),before);
   assert.ok(fs.readdirSync(root).every(name=>!name.startsWith('.nocturne-')));
  }finally{source.makeCopy=makeCopy;}
  source.migrateTo(dest,staged=>recovery.restore(staged,file));
  source.close();source=null;
  assert.deepEqual(fs.readFileSync(file),before);
  const newBytes=fs.readFileSync(dest);
  assert.throws(()=>new legacy.ProjectStoreV3(dest,password));
  assert.deepEqual(fs.readFileSync(dest),newBytes);
  copy=new ProjectStoreV3(dest,password);
  if(protectedProject){assert.equal(copy.restoreProtectedRecovery(),1);assert.equal(copy.restoreProtectedRecovery(),0);}
  const moved=copy.snapshot();
  assert.equal(moved.activeId,previous.activeId);
  assert.equal(moved.projectId,previous.projectId);
  assert.deepEqual(moved.folders,previous.folders);
  assert.deepEqual(moved.tags,previous.tags);
  assert.deepEqual(copy.listTrash(),previousTrash);
  assert.deepEqual(copy.captureDraft(),capture);
  assert.equal(moved.notes[0].readOnly,false);
  assert.equal(moved.notes[0].title,'Legacy draft');
  assert.deepEqual({...stripMode(moved.notes[0]),title:previous.notes[0].title,updatedAt:previous.notes[0].updatedAt},previous.notes[0]);
  if(protectedProject){
   copy.setNoteReadOnly('active',true);
   assert.throws(()=>copy.saveProtectedRecovery({...payload('active','Blocked'),editGeneration:1}),/только для чтения/);
   const rekeyed=file+'.rekeyed.ns';copy.copyTo(rekeyed,{password:rekey});
   assert.throws(()=>new ProjectStoreV3(rekeyed,key),/пароль/);
   converted=new ProjectStoreV3(rekeyed,rekey);
   assert.equal(converted.snapshot().notes[0].readOnly,true);
   assert.equal(fs.readFileSync(rekeyed).includes(Buffer.from('Legacy draft')),false);
  }
 }finally{converted?.close();copy?.close();source?.close();original?.close();}
}
try{verify(false);verify(true);console.log('PASS actual 3.0 plain and SQLCipher sources, original file identity, recovery, metadata, old-version rejection and encrypted copy with read-only');}
finally{key.fill(0);wrong.fill(0);rekey.fill(0);fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
