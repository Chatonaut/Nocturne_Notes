'use strict';
const fs=require('node:fs');
const path=require('node:path');

const exists=file=>fs.existsSync(file);
function encryptedFile(file){
 const fd=fs.openSync(file,'r');
 try{
  const header=Buffer.alloc(16),size=fs.fstatSync(fd).size;
  fs.readSync(fd,header,0,16,0);
  return header.toString('utf8')!=='SQLite format 3\u0000'&&size>=4096&&size%4096===0;
 }finally{fs.closeSync(fd);}
}
function sameFile(a,b){
 // Windows file IDs can exceed Number.MAX_SAFE_INTEGER.
 const x=fs.statSync(a,{bigint:true,throwIfNoEntry:false});
 const y=fs.statSync(b,{bigint:true,throwIfNoEntry:false});
 if(!x||!y){
  const normalized=value=>{
   const resolved=path.resolve(value);
   return process.platform==='win32'?resolved.toLowerCase():resolved;
  };
  return normalized(a)===normalized(b);
 }
 if(x.ino!==0n&&y.ino!==0n)return x.dev===y.dev&&x.ino===y.ino;
 if(fs.realpathSync.native(a)===fs.realpathSync.native(b))return true;
 throw new Error('Выберите другое имя файла');
}
function assertReplaceable(file,checkSidecars=true){
 if(!exists(file))return;
 const stat=fs.lstatSync(file);
 if(stat.nlink>1)throw new Error('Нельзя заменить проект с несколькими жесткими ссылками');
 if(!stat.isFile()||stat.isSymbolicLink()||(checkSidecars&&['-journal','-wal','-shm'].some(s=>exists(file+s)))){
  throw new Error('Проект уже открыт или заблокирован');
 }
}
function publishCopy(tmp,file,overwrite){
 if(overwrite){
  assertReplaceable(file);
  fs.renameSync(tmp,file);
  return;
 }
 if(exists(file))throw new Error('Файл проекта уже существует');
 try{fs.linkSync(tmp,file);}
 catch(error){
  if(!['EPERM','ENOTSUP','EOPNOTSUPP','EXDEV'].includes(error.code))throw error;
  const fd=fs.openSync(file,'wx');
  fs.closeSync(fd);
  try{fs.renameSync(tmp,file);}
  catch(renameError){
   if(exists(file)&&fs.statSync(file).size===0)fs.unlinkSync(file);
   throw renameError;
  }
 }
}
module.exports={exists,encryptedFile,sameFile,assertReplaceable,publishCopy};
