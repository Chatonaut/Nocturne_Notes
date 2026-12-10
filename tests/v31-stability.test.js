'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {newProjectV3,ProjectStoreV3}=require('../storage-v3');
const {RecoveryStore}=require('../recovery');
const {noteBatch,valid}=require('../ipc-contract');

function project(run){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v31-'));
 const file=path.join(dir,'original.ns');
 let store;
 try{
  newProjectV3(file,[{id:'editable',title:'Editable',html:'<p>One</p>'},{id:'guarded',title:'Guarded',html:'<p>Two</p>'}]);
  store=new ProjectStoreV3(file);
  return run(store,dir);
 }finally{store?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
const edit=(id,title,editGeneration)=>({id,title,html:'<p>New text</p>',editGeneration});

test('read-only state guards content, deletion, folder cascades and stale editors',()=>project((store,dir)=>{
 const folder=store.createFolder('Folder');
 const tag=store.createTag('Tag');
 store.moveNote('guarded',folder.id);
 store.setNoteReadOnly('guarded',true);
 assert.throws(()=>store.updateNote(edit('guarded','Rejected',1)),/только для чтения/);
 assert.throws(()=>store.updateNotes([edit('editable','Must roll back'),edit('guarded','Rejected',1)]),/только для чтения/);
 assert.equal(store.noteContent('editable').title,'Editable');
 assert.throws(()=>store.trashNote('guarded'),/только для чтения/);
 assert.throws(()=>store.deleteFolder(folder.id),/только для чтения/);
 assert.equal(store.noteContent('guarded').title,'Guarded');
 store.setNoteTags('guarded',[tag.id]);
 store.setPinned('guarded',true);
 const copied=store.duplicateNote('guarded');
 assert.equal(copied.notes.find(note=>note.id===copied.activeId).readOnly,false);
 const file=path.join(dir,'copy.ns');store.copyTo(file);
 const reopened=new ProjectStoreV3(file);
 try{assert.equal(reopened.snapshot().notes.find(note=>note.id==='guarded').readOnly,true);}finally{reopened.close();}
 store.setNoteReadOnly('guarded',false);
 assert.throws(()=>store.updateNote(edit('guarded','Stale',1)),/режим редактирования/i);
 store.updateNote(edit('guarded','Valid',2));
 store.setPinned('guarded',false);
 store.trashNote('guarded');store.restoreTrash('guarded');
 assert.throws(()=>store.updateNote(edit('guarded','Stale after restore',2)),/режим редактирования/i);
 assert.equal(store.snapshot().notes.find(note=>note.id==='guarded').readOnly,false);
}));

test('recovery uses the saved base rather than wall time and respects reopened edit generations',t=>project((store,dir)=>{
 const recovery=new RecoveryStore(path.join(dir,'recovery'));
 const now=t.mock.method(Date,'now',()=>1);
 const first=edit('editable','Edited after clock moved backwards');
 recovery.save(store.path,first,store.editableNote(first.id));
 assert.equal(recovery.restore(store),1);
 assert.equal(recovery.restore(store),0);
 assert.equal(store.noteContent(first.id).title,first.title);
 now.mock.mockImplementation(()=>9_000_000_000_000);
 recovery.save(store.path,edit(first.id,'Obsolete draft'),store.editableNote(first.id));
 now.mock.mockImplementation(()=>2);
 store.updateNote(edit(first.id,'Latest committed title'));
 assert.equal(recovery.restore(store),0);
 recovery.save(store.path,edit(first.id,'Older edit session'),store.editableNote(first.id));
 store.setNoteReadOnly(first.id,true);
 store.setNoteReadOnly(first.id,false);
 assert.equal(recovery.restore(store),0);
 assert.equal(store.noteContent(first.id).title,'Latest committed title');
}));

test('copy publication fails closed on unsupported links, full disk and destination substitution',t=>project((store,dir)=>{
 const target=path.join(dir,'copy.ns');
 const original=fs.readFileSync(store.path);
 const linkErrors=process.platform==='win32'?['ENOTSUP','EISDIR']:['ENOTSUP'];
 for(const code of linkErrors){
  const link=t.mock.method(fs,'linkSync',()=>{throw Object.assign(new Error('Unsupported links'),{code});});
  try{
   assert.throws(()=>store.copyTo(target),/безопасное создание/);
   assert.equal(fs.existsSync(target),false);
  }finally{link.mock.restore();}
 }
 const makeCopy=store.makeCopy.bind(store);
 const full=t.mock.method(store,'makeCopy',file=>{fs.writeFileSync(file,'partial');throw Object.assign(new Error('Synthetic full disk'),{code:'ENOSPC'});});
 assert.throws(()=>store.copyTo(target),{code:'ENOSPC'});
 assert.equal(fs.existsSync(target),false);
 full.mock.restore();
 fs.writeFileSync(target,'Original destination');
 t.mock.method(store,'makeCopy',(...args)=>{
  makeCopy(...args);
  fs.renameSync(target,target+'.previous');
  fs.writeFileSync(target,'Concurrent destination');
 });
 assert.throws(()=>store.copyTo(target,{overwrite:true}),/файл проекта изменился/i);
 assert.equal(fs.readFileSync(target,'utf8'),'Concurrent destination');
 assert.deepEqual(fs.readFileSync(store.path),original);
 assert.ok(fs.readdirSync(dir).every(name=>!name.startsWith('.nocturne-')));
}));

test('incomplete V3 structure is rejected without changing the file',()=>project((store)=>{
 const file=store.path;store.close();
 const raw=new DatabaseSync(file);
 raw.exec('DROP TRIGGER notes_id_not_in_trash_insert');raw.close();
 const before=fs.readFileSync(file);
 assert.throws(()=>new ProjectStoreV3(file),/файл поврежден/);
 assert.deepEqual(fs.readFileSync(file),before);
}));

test('batch size, duplicate identifiers and read-only commands are validated',()=>{
 const note=edit('id','Title');
 assert.ok(noteBatch([note],100,1));
 assert.equal(noteBatch([note],10,1),false);
 assert.equal(noteBatch([note,note],100,2),false);
 assert.equal(noteBatch([note,edit('next','Title')],100,1),false);
 assert.equal(valid('update-note',edit('id','Title',-1)),false);
 assert.ok(valid('set-note-read-only',{id:'id',readOnly:true}));
 assert.equal(valid('set-note-read-only',{id:'id',readOnly:1}),false);
});
