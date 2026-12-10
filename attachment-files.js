'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {extract}=require('./attachments');
const {assertReplaceable,publishCopy}=require('./project-files');

const OPEN_EXTENSIONS=new Set(['.txt','.pdf','.png','.jpg','.jpeg','.gif','.webp','.bmp',
 '.docx','.xlsx','.pptx','.odt','.ods','.odp','.zip','.7z','.rar','.wav','.mp3','.mp4']);
let prefix='NocturneNotes-attachment-';
const markerName='.nocturne-attachment';
const markerContent='Nocturne Notes temporary attachment v1';
const live=new Set();

function temporaryRoot(){return fs.realpathSync.native(os.tmpdir());}
function cleanupDirectory(directory){
 try{
  const dir=fs.lstatSync(directory);
  if(!dir.isDirectory()||dir.isSymbolicLink()||fs.realpathSync.native(directory)!==directory)return false;
  const marker=path.join(directory,markerName),mark=fs.lstatSync(marker);
  if(!mark.isFile()||mark.nlink!==1||mark.size!==Buffer.byteLength(markerContent)||
   fs.readFileSync(marker,'utf8')!==markerContent)return false;
  for(const entry of fs.readdirSync(directory)){
   if(entry===markerName)continue;
   if(!/^attachment\.[a-z0-9]+$/.test(entry)||!OPEN_EXTENSIONS.has(path.extname(entry)))return false;
   const file=path.join(directory,entry),info=fs.lstatSync(file);
   if(!info.isFile()||info.nlink!==1||fs.realpathSync.native(file)!==file)return false;
   fs.unlinkSync(file);
  }
  fs.unlinkSync(marker);fs.rmdirSync(directory);return true;
 }catch{return false;}
}
function cleanupOpened(){
 let blocked=false;
 for(const directory of live){
  if(cleanupDirectory(directory))live.delete(directory);
  else blocked=true;
 }
 return !blocked;
}
function cleanupPrevious(profile){
 prefix='NocturneNotes-attachment-'+createHash('sha256').update(profile).digest('hex').slice(0,16)+'-';
 const root=temporaryRoot();
 for(const name of fs.readdirSync(root)){
  if(new RegExp('^'+prefix+'[0-9a-f-]{36}$','i').test(name))cleanupDirectory(path.join(root,name));
 }
}
function canOpen(name){return OPEN_EXTENSIONS.has(path.extname(name).toLowerCase());}
async function writeBytes(db,blob,file,signal){
 const handle=await fs.promises.open(file,'wx',0o600);
 try{await extract(db,blob,handle,signal);}
 finally{await handle.close();}
}
async function prepareOpen(db,blob,signal){
 if(!canOpen(blob.name))throw new Error('ATTACHMENT_SAVE_ONLY');
 const directory=path.join(temporaryRoot(),prefix+randomUUID());
 await fs.promises.mkdir(directory,{mode:0o700});
 try{await fs.promises.writeFile(path.join(directory,markerName),markerContent,{flag:'wx',mode:0o600});}
 catch(error){try{await fs.promises.rmdir(directory);}catch{}throw error;}
 live.add(directory);
 const file=path.join(directory,'attachment'+path.extname(blob.name).toLowerCase());
 try{await writeBytes(db,blob,file,signal);return file;}
 catch(error){if(cleanupDirectory(directory))live.delete(directory);throw error;}
}
async function saveTo(db,blob,destination,signal){
 const file=path.resolve(destination),expected=assertReplaceable(file,false);
 const directory=await fs.promises.mkdtemp(path.join(path.dirname(file),'.nocturne-attachment-'));
 const stage=path.join(directory,'export');
 try{
  await writeBytes(db,blob,stage,signal);
  if(signal.aborted)throw new Error('ATTACHMENT_CANCELLED');
  publishCopy(stage,file,expected);
 }finally{
  try{await fs.promises.unlink(stage);}catch(error){if(error.code!=='ENOENT')console.warn('Attachment export cleanup failed');}
  try{await fs.promises.rmdir(directory);}catch{console.warn('Attachment export directory cleanup failed');}
 }
}
module.exports={canOpen,prepareOpen,saveTo,cleanupOpened,cleanupPrevious};
