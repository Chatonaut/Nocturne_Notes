'use strict';
const {createHash,randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

const CHUNK_BYTES=512*1024;
const MAX_FILE_BYTES=100*1024**2;
const MAX_PROJECT_BYTES=1024**3;
const ATTACHMENT_SCHEMA=[
 'CREATE TABLE attachment_blobs(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL CHECK(length(sha256)=64),size INTEGER NOT NULL CHECK(size BETWEEN 0 AND 104857600),UNIQUE(sha256,size)) STRICT;',
 'CREATE TABLE attachment_chunks(blob_id TEXT NOT NULL REFERENCES attachment_blobs(id) ON DELETE CASCADE,part INTEGER NOT NULL CHECK(part>=0),bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 524288),PRIMARY KEY(blob_id,part)) STRICT;',
 'CREATE TABLE attachment_refs(id TEXT PRIMARY KEY,note_id TEXT REFERENCES notes(id) DEFERRABLE INITIALLY DEFERRED,trash_id TEXT REFERENCES note_trash(id) DEFERRABLE INITIALLY DEFERRED,blob_id TEXT NOT NULL REFERENCES attachment_blobs(id),name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),CHECK((note_id IS NULL)<>(trash_id IS NULL))) STRICT;',
 'CREATE INDEX attachment_live ON attachment_refs(note_id,id);',
 'CREATE INDEX attachment_trash ON attachment_refs(trash_id,id);',
 'CREATE INDEX attachment_links ON attachment_refs(blob_id);'
];
const cancelled=()=>new Error('ATTACHMENT_CANCELLED');
const corrupt=()=>new Error('ATTACHMENT_CORRUPT');
function verifyLive(signal){if(signal?.aborted)throw cancelled();}
function nameForFile(file){
 const name=path.basename(file);
 if(file.includes('\u0000'))throw new Error('ATTACHMENT_INVALID_FILE');
 if(!name||[...name].length>255||/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(name)||/[. ]$/.test(name)||
  /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name))throw new Error('ATTACHMENT_INVALID_FILE');
 return name;
}
function identity(a,b){return a.isFile()&&b.isFile()&&a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev&&a.birthtimeNs===b.birthtimeNs&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.size===b.size;}
function projectUsage(db){return db.prepare('SELECT coalesce(sum(size),0) AS used FROM attachment_blobs').get().used;}
function list(db,noteId){
 return {files:db.prepare('SELECT r.id,r.name,b.size FROM attachment_refs r JOIN attachment_blobs b ON b.id=r.blob_id WHERE r.note_id=? ORDER BY r.rowid').all(noteId).map(row=>({...row})),
  used:projectUsage(db),quota:MAX_PROJECT_BYTES};
}
function dropUnused(db){
 db.exec('DELETE FROM attachment_blobs WHERE NOT EXISTS (SELECT 1 FROM attachment_refs WHERE blob_id=attachment_blobs.id)');
}
function remove(store,noteId,attachmentId){
 if(store.noteReadOnly(noteId))throw new Error('Заметка доступна только для чтения');
 return store.transaction(()=>{
  if(!store.db.prepare('DELETE FROM attachment_refs WHERE note_id=? AND id=?').run(noteId,attachmentId).changes)throw new Error('ATTACHMENT_NOT_FOUND');
  dropUnused(store.db);store.touchRevision();
  return list(store.db,noteId);
 });
}
async function readChunk(handle,buffer,length,position){
 let offset=0;
 while(offset<length){
  const {bytesRead}=await handle.read(buffer,offset,length-offset,position+offset);
  if(!bytesRead)throw new Error('ATTACHMENT_CHANGED');
  offset+=bytesRead;
 }
 return buffer.subarray(0,length);
}
async function addFile(store,noteId,file,signal){
 if(store.noteReadOnly(noteId))throw new Error('Заметка доступна только для чтения');
 const name=nameForFile(file),initial=await fs.promises.lstat(file,{bigint:true});
 if(!initial.isFile()||initial.nlink!==1n)throw new Error('ATTACHMENT_INVALID_FILE');
 if(initial.size>BigInt(MAX_FILE_BYTES))throw new Error('ATTACHMENT_FILE_LIMIT');
 const handle=await fs.promises.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 const bytes=Buffer.allocUnsafe(Math.min(Number(initial.size),CHUNK_BYTES));
 const db=store.db;
 try{
  if(!identity(initial,await handle.stat({bigint:true})))throw new Error('ATTACHMENT_CHANGED');
  const size=Number(initial.size),hash=createHash('sha256');
  for(let offset=0;offset<size;offset+=CHUNK_BYTES){
   verifyLive(signal);hash.update(await readChunk(handle,bytes,Math.min(CHUNK_BYTES,size-offset),offset));
  }
  const sha=hash.digest('hex');
  if(!identity(initial,await fs.promises.lstat(file,{bigint:true})))throw new Error('ATTACHMENT_CHANGED');
  verifyLive(signal);
  const existing=db.prepare('SELECT id FROM attachment_blobs WHERE sha256=? AND size=?').get(sha,size);
  if(existing&&db.prepare('SELECT id FROM attachment_refs WHERE note_id=? AND blob_id=? AND name=? LIMIT 1').get(noteId,existing.id,name))return false;
  db.exec('BEGIN IMMEDIATE');
  try{
   const blobId=existing?.id||randomUUID();
   if(!existing){
    if(projectUsage(db)+size>MAX_PROJECT_BYTES)throw new Error('ATTACHMENT_QUOTA');
    db.prepare('INSERT INTO attachment_blobs VALUES(?,?,?)').run(blobId,sha,size);
    const append=db.prepare('INSERT INTO attachment_chunks VALUES(?,?,?)'),verify=createHash('sha256');
    for(let offset=0,part=0;offset<size;offset+=CHUNK_BYTES,part++){
     verifyLive(signal);
     const chunk=await readChunk(handle,bytes,Math.min(CHUNK_BYTES,size-offset),offset);
     append.run(blobId,part,chunk);verify.update(chunk);
    }
    if(verify.digest('hex')!==sha||!identity(initial,await handle.stat({bigint:true}))||
     !identity(initial,await fs.promises.lstat(file,{bigint:true})))throw new Error('ATTACHMENT_CHANGED');
   }
   verifyLive(signal);
   db.prepare('INSERT INTO attachment_refs(id,note_id,blob_id,name) VALUES(?,?,?,?)').run(randomUUID(),noteId,blobId,name);
   store.touchRevision();db.exec('COMMIT');return true;
  }catch(error){try{db.exec('ROLLBACK');}catch{}throw error;}
 }finally{bytes.fill(0);await handle.close();}
}
function attachment(db,noteId,attachmentId){
 const row=db.prepare('SELECT r.name,b.id,b.size,b.sha256 FROM attachment_refs r JOIN attachment_blobs b ON b.id=r.blob_id WHERE r.note_id=? AND r.id=?').get(noteId,attachmentId);
 if(!row)throw new Error('ATTACHMENT_NOT_FOUND');
 return row;
}
function* checkedChunks(db,blob){
 const select=db.prepare('SELECT bytes FROM attachment_chunks WHERE blob_id=? AND part=?');
 const hash=createHash('sha256'),count=Math.ceil(blob.size/CHUNK_BYTES);
 if(db.prepare('SELECT count(*) AS n FROM attachment_chunks WHERE blob_id=?').get(blob.id).n!==count)throw corrupt();
 for(let part=0;part<count;part++){
  const row=select.get(blob.id,part),size=Math.min(blob.size-part*CHUNK_BYTES,CHUNK_BYTES);
  if(!row||row.bytes.byteLength!==size)throw corrupt();
  hash.update(row.bytes);yield row.bytes;
 }
 if(hash.digest('hex')!==blob.sha256)throw corrupt();
}
async function extract(db,blob,handle,signal){
 for(const bytes of checkedChunks(db,blob)){
  try{
   verifyLive(signal);
   let offset=0;
   while(offset<bytes.length){
    const {bytesWritten}=await handle.write(bytes,offset,bytes.length-offset);
    if(!bytesWritten)throw corrupt();
    offset+=bytesWritten;
   }
  }finally{bytes.fill(0);}
 }
 verifyLive(signal);await handle.sync();
}
function copy(source,destination,checkpoint){
 const insertBlob=destination.prepare('INSERT INTO attachment_blobs VALUES(?,?,?)');
 const insertPart=destination.prepare('INSERT INTO attachment_chunks VALUES(?,?,?)');
 const insertRef=destination.prepare('INSERT INTO attachment_refs VALUES(?,?,?,?,?)');
 for(const blob of source.prepare('SELECT id,sha256,size FROM attachment_blobs ORDER BY id').all()){
  insertBlob.run(blob.id,blob.sha256,blob.size);
  let part=0;
  for(const bytes of checkedChunks(source,blob)){try{checkpoint();insertPart.run(blob.id,part++,Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));}finally{bytes.fill(0);}}
 }
 for(const row of source.prepare('SELECT * FROM attachment_refs ORDER BY rowid').all())insertRef.run(row.id,row.note_id,row.trash_id,row.blob_id,row.name);
}
function verifyCopy(source,destination,checkpoint){
 for(const table of ['attachment_blobs','attachment_refs']){
  const data=db=>db.prepare('SELECT * FROM '+table+' ORDER BY id').all();
  if(JSON.stringify(data(source))!==JSON.stringify(data(destination)))throw corrupt();
 }
 for(const blob of destination.prepare('SELECT id,sha256,size FROM attachment_blobs').all()){
  for(const bytes of checkedChunks(destination,blob)){bytes.fill(0);checkpoint();}
 }
}
module.exports={ATTACHMENT_SCHEMA,MAX_FILE_BYTES,MAX_PROJECT_BYTES,nameForFile,list,dropUnused,remove,addFile,attachment,extract,copy,verifyCopy};
