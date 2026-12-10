'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const test=require('node:test');
const {ProjectStoreV3,newProjectV3,USER_VERSION}=require('../storage-v3');
const {assertReplaceable}=require('../project-files');
const {runMaintenance,optimizeProject}=require('../project-maintenance');
const attachments=require('../attachments');
const files=require('../attachment-files');
const {valid}=require('../ipc-contract');

const note=(id)=>({id,title:id,html:'<p>Synthetic project</p>'});
function fixture(t,password=null){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-attachment-test-'));
 const file=path.join(directory,'project.ns');
 newProjectV3(file,{password,notes:['one','two','three'].map(note)});
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
 return {directory,file};
}
function linkedFile(directory,name,data){
 const file=path.join(directory,name);fs.writeFileSync(file,data);return file;
}
for(const encrypted of [false,true]){
 const needsBinding=encrypted&&!fs.existsSync(path.join(__dirname,'../native/build/Release/nocturne_cipher.node'));
 test((encrypted?'SQLCipher':'SQLite')+' preserves attachments, unique references, copy integrity and full VACUUM',{skip:needsBinding},async t=>{
  const password=encrypted?crypto.randomBytes(32):null,{directory,file}=fixture(t,password);
  const bytes=crypto.randomBytes(524288+37),other=crypto.randomBytes(524288+39);
  const first=linkedFile(directory,'first.pdf',bytes),alias=linkedFile(directory,'same.pdf',bytes);
  const third=linkedFile(directory,'third.txt',other);
  const signal=new AbortController().signal;
  let db=new ProjectStoreV3(file,password);
  try{
   assert.equal(db.schemaVersion,USER_VERSION);
   await attachments.addFile(db,'one',first,signal);
   await attachments.addFile(db,'two',alias,signal);
   assert.equal(await attachments.addFile(db,'one',first,signal),false);
   assert.equal(attachments.list(db.db,'one').used,bytes.length);
   assert.equal(db.snapshot().notes.find(n=>n.id==='one').attachmentCount,1);
   assert.equal(JSON.stringify(db.snapshot()).includes('first.pdf'),false);
   const copy=db.duplicateNote('one');
   assert.equal(attachments.list(db.db,copy.activeId).files.length,1);
   db.trashNote('two');
   const trashBytes=attachments.list(db.db,'one').used;
   assert.equal(trashBytes,bytes.length);
   db.restoreTrash('two');
   db.setNoteReadOnly('one',true);
   const link=attachments.list(db.db,'one').files[0];
   await assert.rejects(attachments.addFile(db,'one',third,signal),/чтения/);
   assert.throws(()=>attachments.remove(db,'one',link.id),/чтения/);
   const output=path.join(directory,'output.pdf');
   await files.saveTo(db.db,attachments.attachment(db.db,'one',link.id),output,signal);
   assert.deepEqual(fs.readFileSync(output),bytes);
   const otherPassword=encrypted?null:crypto.randomBytes(32),destination=path.join(directory,'copy.ns');
   db.copyTo(destination,{password:otherPassword});
   const copied=new ProjectStoreV3(destination,otherPassword);
   try{
    assert.equal(copied.noteReadOnly('one'),true);
    assert.deepEqual(attachments.list(copied.db,'one'),attachments.list(db.db,'one'));
    const copiedOutput=path.join(directory,'copied.pdf');
    await files.saveTo(copied.db,attachments.attachment(copied.db,'one',link.id),copiedOutput,signal);
    assert.deepEqual(fs.readFileSync(copiedOutput),bytes);
   }finally{copied.close();otherPassword?.fill(0);}
   if(encrypted){
    const replacement=crypto.randomBytes(32),rekeyed=path.join(directory,'rekey.ns');
    try{
     db.copyTo(rekeyed,{password:replacement});
     assert.throws(()=>new ProjectStoreV3(rekeyed,password),/пароль/i);
     const protectedCopy=new ProjectStoreV3(rekeyed,replacement);
     try{
      const protectedOutput=path.join(directory,'rekeyed.pdf');
      await files.saveTo(protectedCopy.db,attachments.attachment(protectedCopy.db,'one',link.id),protectedOutput,signal);
      assert.deepEqual(fs.readFileSync(protectedOutput),bytes);
     }finally{protectedCopy.close();}
    }finally{replacement.fill(0);}
   }
   await attachments.addFile(db,'three',third,signal);
   attachments.remove(db,'three',attachments.list(db.db,'three').files[0].id);
   const job={type:'optimize',file,key:password,identity:assertReplaceable(file,false),projectId:db.projectId(),revision:db.revision()};
   db.close();db=null;
   const res=await runMaintenance(job);
   assert.ok(res.beforeFree>0);
   assert.ok(res.released>0);
   assert.equal(res.afterFree,0);
   db=new ProjectStoreV3(file,password);
   assert.deepEqual(attachments.list(db.db,'one').files,[link]);
   db.setNoteReadOnly('one',false);
   attachments.remove(db,'one',link.id);
   db.trashNote('two');db.purgeTrash('two');
   assert.equal(attachments.list(db.db,'one').used,bytes.length);
   db.trashNote(copy.activeId);db.purgeTrash(copy.activeId);
   assert.equal(attachments.list(db.db,'one').used,0);
  }finally{db?.close();password?.fill(0);}
 });
}
test('attachment errors reject partial output and cancelled, replaced or disallowed files',async t=>{
 const {directory,file}=fixture(t),db=new ProjectStoreV3(file),signal=new AbortController();
 try{
  const source=linkedFile(directory,'report.txt',Buffer.from('Integrity marker'));
  signal.abort();
  await assert.rejects(attachments.addFile(db,'one',source,signal.signal),/ATTACHMENT_CANCELLED/);
  assert.equal(attachments.list(db.db,'one').files.length,0);
  const next=new AbortController().signal;
  await attachments.addFile(db,'one',source,next);
  const row=attachments.list(db.db,'one').files[0],blob=attachments.attachment(db.db,'one',row.id);
  db.db.prepare('UPDATE attachment_chunks SET bytes=? WHERE blob_id=?').run(Buffer.from('Wrong'),blob.id);
  const output=path.join(directory,'protected-destination.txt');
  fs.writeFileSync(output,'preserve me');
  await assert.rejects(files.saveTo(db.db,blob,output,next),/ATTACHMENT_CORRUPT/);
  assert.equal(fs.readFileSync(output,'utf8'),'preserve me');
  assert.equal(files.canOpen('run.exe'),false);
  assert.equal(files.canOpen('shortcut.lnk'),false);
  assert.equal(files.canOpen('report.pdf'),true);
  assert.throws(()=>attachments.nameForFile('COM1.txt'),/ATTACHMENT_INVALID_FILE/);
  assert.throws(()=>attachments.nameForFile('report.txt:ads'),/ATTACHMENT_INVALID_FILE/);
  const request={project:crypto.randomUUID(),session:crypto.randomUUID(),note:'one',file:row.id};
  assert.equal(valid('attachment-open',request),true);
  assert.equal(valid('attachment-open',{...request,session:''}),false);
 }finally{db.close();}
});
test('unique attachment quota includes trash and accepts the exact limit and duplicates',async t=>{
 const {directory,file}=fixture(t),store=new ProjectStoreV3(file);
 try{
  store.trashNote('three');
  // Seed logical sizes so the quota paths run without creating a gigabyte fixture.
  const insert=store.db.prepare('INSERT INTO attachment_blobs VALUES(?,?,?)');
  const link=store.db.prepare('INSERT INTO attachment_refs(id,trash_id,blob_id,name) VALUES(?,?,?,?)');
  const contents=Buffer.from('four');
  const reserved=attachments.MAX_PROJECT_BYTES-contents.length;
  for(let remaining=reserved;remaining>0;){
   const size=Math.min(attachments.MAX_FILE_BYTES,remaining),id=crypto.randomUUID();
   insert.run(id,crypto.createHash('sha256').update(id).digest('hex'),size);
   link.run(crypto.randomUUID(),'three',id,'quota-fixture.bin');
   remaining-=size;
  }
  const source=linkedFile(directory,'limit.txt',contents);
  const signal=new AbortController().signal;
  assert.equal(await attachments.addFile(store,'one',source,signal),true);
  assert.equal(attachments.list(store.db,'one').used,attachments.MAX_PROJECT_BYTES);
  assert.equal(await attachments.addFile(store,'two',source,signal),true);
  const extra=linkedFile(directory,'over.txt',Buffer.from('x'));
  await assert.rejects(attachments.addFile(store,'two',extra,signal),/ATTACHMENT_QUOTA/);
  assert.equal(attachments.list(store.db,'two').files.length,1);
 }finally{store.close();}
});

test('a busy project or insufficient disk space leaves the last saved project intact',async t=>{
 const {file}=fixture(t),store=new ProjectStoreV3(file);
 try{
  const before=fs.readFileSync(file),snapshot=store.snapshot();
  const job={type:'optimize',file,identity:assertReplaceable(file,false),projectId:store.projectId(),revision:store.revision()};
  // The current owner holds an exclusive SQLite connection.
  await assert.rejects(runMaintenance(job),/locked|busy|заблокирован/i);
  const noSpace=t.mock.method(fs,'statfsSync',()=>({bavail:1n,bsize:4096n}));
  try{assert.throws(()=>optimizeProject(store),/недостаточно свободного места/i);}
  finally{noSpace.mock.restore();}
  assert.deepEqual(fs.readFileSync(file),before);
  assert.deepEqual(store.snapshot(),snapshot);
 }finally{store.close();}
});

test('a temporarily busy opened attachment is removed on the next cleanup attempt',async t=>{
 const {directory,file}=fixture(t),store=new ProjectStoreV3(file),signal=new AbortController().signal;
 try{
  const source=linkedFile(directory,'sample.txt',Buffer.from('Synthetic attachment'));
  await attachments.addFile(store,'one',source,signal);
  const row=attachments.list(store.db,'one').files[0],blob=attachments.attachment(store.db,'one',row.id);
  const saved=path.join(directory,'user-export.txt');
  await files.saveTo(store.db,blob,saved,signal);
  files.cleanupPrevious(directory);
  const opened=await files.prepareOpen(store.db,blob,signal);
  const unlink=fs.unlinkSync;
  const blocked=t.mock.method(fs,'unlinkSync',target=>{
   if(target===opened)throw Object.assign(Error('Synthetic Windows sharing violation'),{code:'EBUSY'});
   return unlink(target);
  });
  try{
   assert.equal(files.cleanupOpened(),false);
   assert.equal(fs.existsSync(opened),true);
  }finally{blocked.mock.restore();}
  assert.equal(files.cleanupOpened(),true);
  assert.equal(fs.existsSync(opened),false);
  assert.deepEqual(fs.readFileSync(saved),fs.readFileSync(source));
 }finally{files.cleanupOpened();store.close();}
});
