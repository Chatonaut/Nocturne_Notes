'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {ProjectStoreV3,newProjectV3,FORMAT_V3,USER_VERSION,nameKey}=require('../storage-v3');
const {newProject,FORMAT:foreignFormat}=require('../reference/legacy-storage');
function fixture(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v3-store-'));
 const file=path.join(dir,'project.ns'),copy=path.join(dir,'copy.ns');
 try{return fn({dir,file,copy});}finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('draft data check recognizes ordinary edits, metadata and trash without building a snapshot',()=>fixture(({file})=>{
 newProjectV3(file);
 const db=new ProjectStoreV3(file);
 try{
  const initial=db.snapshot().notes[0],titles=[initial.title];
  assert.equal(db.draftHasData(titles),false);
  db.updateNote({id:initial.id,title:initial.title,html:'<p>Written</p>'});
  assert.equal(db.draftHasData(titles),true);
  db.updateNote({id:initial.id,title:initial.title,html:'<p></p>'});
  const folder=db.createFolder('Folder');
  assert.equal(db.draftHasData(titles),true);
  const added=db.addNote('In a folder',folder.id);
  assert.deepEqual(db.noteIdsInFolder(folder.id),[added.id]);
  const snapshot=db.deleteFolder(folder.id,'ru');
  assert.equal(snapshot.notes.length,1);
  assert.equal(db.draftHasData(titles),true);
  db.purgeTrash(added.id);
  assert.equal(db.draftHasData(titles),false);
  db.createTag('Metadata');
  assert.equal(db.draftHasData(titles),true);
 }finally{db.close();}
}));
test('v3 project creates, validates, reopens and retains active note',()=>fixture(({file})=>{
 newProjectV3(file);
 let db=new ProjectStoreV3(file);
 const first=db.snapshot().notes[0];
 assert.equal(db.meta('format'),FORMAT_V3);
 assert.equal(db.db.prepare('PRAGMA user_version').get().user_version,USER_VERSION);
 assert.equal(db.snapshot().notes.length,1);
 const next=db.addNote('Second');
 db.selectNote(next.id);
 db.close();db=new ProjectStoreV3(file);
 assert.equal(db.snapshot().activeId,next.id);
 assert.equal(db.snapshot().notes.length,2);
 assert.equal(db.snapshot().notes[0].id,first.id);
 db.close();
}));

test('a project in another format is refused without conversion',()=>fixture(({file})=>{
 newProject(file,[{title:'Existing note',html:'<p>Existing data</p>'}]);
 const before=fs.readFileSync(file);
 assert.throws(()=>new ProjectStoreV3(file),e=>e.code==='ERR_NOCTURNE_FORMAT_MISMATCH');
 assert.deepEqual(fs.readFileSync(file),before);
}));

test('a foreign SQLite project is refused without rewriting bytes',()=>fixture(({file})=>{
 const db=new DatabaseSync(file);
 db.exec("CREATE TABLE project_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
 db.prepare("INSERT INTO project_meta VALUES('format',?)").run(foreignFormat+'-unknown');
 db.close();const before=fs.readFileSync(file);
 assert.throws(()=>new ProjectStoreV3(file),e=>e.code==='ERR_NOCTURNE_FORMAT_MISMATCH');
 assert.deepEqual(fs.readFileSync(file),before);
}));
test('folder and tag names are normalized, unique case-insensitively and bounded',()=>fixture(({file})=>{
 newProjectV3(file);const db=new ProjectStoreV3(file);
 const folder=db.createFolder('  Work  ');
 assert.equal(folder.name,'Work');
 assert.throws(()=>db.createFolder('work'),/уже существует/);
 assert.throws(()=>db.createFolder('x'.repeat(51)),/от 1 до 50/);
 db.createTag('Straße');
 assert.throws(()=>db.createTag('STRASSE'),/уже существует/);
 assert.throws(()=>db.createTag('x'.repeat(21)),/от 1 до 20/);
 assert.equal(nameKey('Σ'),nameKey('ς'));
 assert.equal(nameKey('é'),nameKey('e\u0301'));
 assert.equal(db.snapshot().folders.length,1);
 db.close();
}));
test('tags are retained through duplicate, trash and restore; content dates do not change on metadata edits',()=>fixture(({file})=>{
 newProjectV3(file);const db=new ProjectStoreV3(file);
 const tagA=db.createTag('Work'),tagB=db.createTag('Personal');
 const note=db.snapshot().notes[0];
 db.setNoteTags(note.id,[tagA.id,tagB.id]);
 const updated=db.updateNote({id:note.id,title:'A',html:'<p>Body</p>'});
 const unchanged=db.updateNote({id:note.id,title:'A',html:'<p>Body</p>'});
 assert.equal(unchanged.updatedAt,updated.updatedAt);
 const copy=db.duplicateNote(note.id);
 assert.notEqual(copy.notes.find(n=>n.id!==note.id).id,note.id);
 const copyNote=copy.notes.find(n=>n.id!==note.id);
 assert.deepEqual(copyNote.tags.sort(),[tagA.id,tagB.id].sort());
 db.trashNote(copyNote.id);
 assert.deepEqual(db.listTrash()[0].tags.sort(),[tagA.id,tagB.id].sort());
 db.restoreTrash(copyNote.id);
 assert.deepEqual(db.snapshot().notes.find(n=>n.id===copyNote.id).tags.sort(),[tagA.id,tagB.id].sort());
 db.close();
}));
test('tag limits and live/trash identity constraints are enforced against direct SQL',()=>fixture(({file})=>{
 newProjectV3(file,[{id:'one',title:'One',html:'<p></p>'},{id:'two',title:'Two',html:'<p></p>'}]);
 const db=new ProjectStoreV3(file),note=db.snapshot().notes[0],other=db.snapshot().notes[1];
 const tags=[];for(let i=0;i<21;i++)tags.push(db.createTag('T'+i));
 db.setNoteTags(note.id,tags.slice(0,20).map(t=>t.id));
 db.setNoteTags(other.id,[tags[20].id]);
 assert.throws(()=>db.setNoteTags(note.id,tags.map(t=>t.id)),/20 тегов/);
 assert.throws(()=>db.db.prepare('UPDATE note_tags SET note_id=? WHERE note_id=? AND tag_id=?').run(note.id,other.id,tags[20].id),/tag limit/);
 db.trashNote(other.id);
 assert.throws(()=>db.db.prepare("INSERT INTO notes(id,title,html,folder_id,sort_order,pin_order,created_at,updated_at) VALUES(?,?,?,NULL,0,NULL,1,1)").run(other.id,'Collision','<p></p>'),/live\/trash identity collision/);
 assert.throws(()=>db.db.exec('DELETE FROM project_state'),/project state required/);
 assert.equal(db.db.prepare('SELECT count(*) AS n FROM notes').get().n,1);
 db.close();
}));
test('folder cap is enforced in SQLite and folder deletion preserves safety rules',()=>fixture(({file})=>{
 newProjectV3(file,[{id:'one',title:'One',html:'<p></p>'},{id:'two',title:'Two',html:'<p></p>'},{id:'three',title:'Three',html:'<p></p>'}]);
 const db=new ProjectStoreV3(file),first=db.snapshot().notes[0],second=db.snapshot().notes[1],third=db.snapshot().notes[2];
 const folders=[];for(let i=0;i<50;i++)folders.push(db.createFolder('Folder '+i));
 assert.equal(db.snapshot().folders.length,50);
 assert.throws(()=>db.createFolder('Folder 50'),/folder limit|50/);
 db.moveNote(first.id,folders[0].id);db.moveNote(second.id,folders[0].id);
 db.setPinned(first.id,true);
 assert.throws(()=>db.deleteFolder(folders[0].id),/открепите/);
 db.setPinned(first.id,false);
 db.deleteFolder(folders[0].id);
 assert.equal(db.listTrash().length,2);
 assert.equal(db.snapshot().notes.length,1);
 assert.equal(db.snapshot().activeId,third.id);
 db.close();
}));
test('cannot delete the last live note; restore falls back to root if source folder was deleted',()=>fixture(({file})=>{
 newProjectV3(file,[{id:'one',title:'One',html:'<p></p>'},{id:'two',title:'Two',html:'<p></p>'}]);
 const db=new ProjectStoreV3(file),folder=db.createFolder('Folder'),notes=db.snapshot().notes;
 db.moveNote(notes[0].id,folder.id);db.trashNote(notes[0].id);
 assert.equal(db.listTrash()[0].originalFolderId,folder.id);
 db.deleteFolder(folder.id);
 const restored=db.restoreTrash(notes[0].id);
 assert.equal(restored.notes.find(n=>n.id===notes[0].id).folderId,null);
 db.trashNote(notes[1].id);
 assert.throws(()=>db.trashNote(notes[0].id),/последнюю/);
 assert.equal(db.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.equal(db.db.prepare('PRAGMA foreign_key_check').all().length,0);
 db.close();
}));
test('pinned order is global and independent from folder-local manual order and automatic sorting',()=>fixture(({file})=>{
 newProjectV3(file,[{id:'a',title:'Note 10',html:'<p></p>'},{id:'b',title:'Note 2',html:'<p></p>'},{id:'c',title:'Pinned C',html:'<p></p>'},{id:'d',title:'Pinned D',html:'<p></p>'}]);
 const db=new ProjectStoreV3(file),folder=db.createFolder('Folder');
 db.moveNote('a',folder.id);db.moveNote('b',folder.id);db.setPinned('c',true);db.setPinned('d',true);
 db.reorderPinned(['d','c']);
 const pinned=db.snapshot().notes.filter(n=>n.pinned).map(n=>n.id);
 assert.deepEqual(pinned,['d','c']);
 db.setSort('title','asc');
 const ordinary=db.snapshot().notes.filter(n=>!n.pinned);
 assert.deepEqual(ordinary.map(n=>n.title),['Note 2','Note 10']);
 db.setSort('manual','asc');
 assert.deepEqual(db.snapshot().notes.filter(n=>!n.pinned).map(n=>n.id),['a','b']);
 db.reorder(['d','c','b','a']);
 assert.deepEqual(db.snapshot().notes.filter(n=>n.pinned).map(n=>n.id),['d','c']);
 assert.deepEqual(db.snapshot().notes.filter(n=>!n.pinned).map(n=>n.id),['b','a']);
 db.setSort('title','asc');
 assert.throws(()=>db.reorder(['d','c','a','b']),/Ручная сортировка отключена/);
 db.reorder(['d','c','b','a']);
 assert.deepEqual(db.snapshot().notes.filter(n=>n.pinned).map(n=>n.id),['d','c']);
 assert.deepEqual(db.snapshot().notes.filter(n=>!n.pinned).map(n=>n.id),['b','a']);
 db.setSort('title','asc');
 assert.throws(()=>db.reorder(['d','c','a','b']),/Ручная сортировка отключена/);
 db.close();
}));
test('logical copy preserves folders, tags, note/trash metadata and project state',()=>fixture(({file,copy})=>{
 newProjectV3(file,[{id:'a',title:'Alpha',html:'<p>Alpha</p>'},{id:'b',title:'Beta',html:'<p>Beta</p>'}]);
 const db=new ProjectStoreV3(file),folder=db.createFolder('Work'),tag=db.createTag('Focus');
 db.moveNote('b',folder.id);db.setNoteTags('b',[tag.id]);db.setPinned('a',true);db.setSort('updated','desc');
 db.trashNote('b');db.restoreTrash('b');db.setFolderExpanded(folder.id,false);
 const expected=db.snapshot();db.copyTo(copy);db.close();
 const other=new ProjectStoreV3(copy),actual=other.snapshot();
 assert.deepEqual(actual.folders,expected.folders);
 assert.deepEqual(actual.tags,expected.tags);
 assert.deepEqual(actual.notes,expected.notes);
 assert.equal(actual.activeId,expected.activeId);
 assert.equal(actual.sortMode,expected.sortMode);
 assert.equal(actual.sortDirection,expected.sortDirection);
 assert.equal(actual.projectId,expected.projectId);
 assert.equal(other.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 other.close();
}));

test('capture and text imports survive copy and remain idempotent',()=>fixture(({file,copy})=>{
 newProjectV3(file);let db=new ProjectStoreV3(file);
 const draft={requestId:'123e4567-e89b-12d3-a456-426614174000',revision:1,title:'Capture',body:'<b>literal</b>'};
 db.saveCaptureDraft(draft);assert.equal(db.captureDraft().body,draft.body);const noteId=db.commitCapture(draft);
 assert.equal(db.commitCapture(draft),noteId);assert.equal(db.captureDraft(),null);
 db.importTxtBatch([{title:'Imported',html:'<p>text</p>',folderId:null}]);db.copyTo(copy);db.close();db=new ProjectStoreV3(copy);
 assert.equal(db.commitCapture(draft),noteId);assert.ok(db.snapshot().notes.some(n=>n.title==='Imported'));db.close();
}));

test('comma tag batch is atomic and case-normalized',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-tags-'));let store;try{const file=path.join(root,'p.ns');newProjectV3(file);store=new ProjectStoreV3(file);const tags=store.createTags(['Work','work','Home']);assert.equal(tags.length,2);assert.equal(store.createTags(['WORK'])[0].id,tags[0].id);assert.throws(()=>store.createTags(['Fresh','a'.repeat(21)]));assert.equal(store.snapshot().tags.length,2);}finally{store?.close();fs.rmSync(root,{recursive:true,force:true});}});
