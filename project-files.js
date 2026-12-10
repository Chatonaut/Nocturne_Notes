'use strict';
const fs=require('node:fs');
const path=require('node:path');

/** @param {string} file */
const exists=file=>fs.existsSync(file);
/** @typedef {{dev: bigint, ino: bigint, birth: bigint, canonical: string}} FileIdentity */
/** @param {string} file */
function encryptedFile(file){
 const fd=fs.openSync(file,'r');
 try{
  const header=Buffer.alloc(16),size=fs.fstatSync(fd).size;
  fs.readSync(fd,header,0,16,0);
  return header.toString('utf8')!=='SQLite format 3\u0000'&&size>=4096&&size%4096===0;
 }finally{fs.closeSync(fd);}
}
/** @param {string} a @param {string} b */
function sameFile(a,b){
 // Windows file IDs can exceed Number.MAX_SAFE_INTEGER.
 const x=fs.statSync(a,{bigint:true,throwIfNoEntry:false});
 const y=fs.statSync(b,{bigint:true,throwIfNoEntry:false});
 if(!x||!y){
  /** @param {string} value */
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
/** @param {string} file @param {boolean} [checkSidecars] @returns {FileIdentity|null} */
function assertReplaceable(file,checkSidecars=true){
 const stat=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false});
 if(!stat)return null;
 if(stat.nlink>1n)throw new Error('Нельзя заменить проект с несколькими жесткими ссылками');
 if(!stat.isFile()||stat.isSymbolicLink()||(checkSidecars&&['-journal','-wal','-shm'].some(s=>exists(file+s)))){
  throw new Error('Проект уже открыт или заблокирован');
 }
 return {dev:stat.dev,ino:stat.ino,birth:stat.birthtimeNs,canonical:fs.realpathSync.native(file)};
}
/** @param {string} tmp @param {string} file @param {FileIdentity|null} [expected] */
function publishCopy(tmp,file,expected=null){
 if(expected){
  const actual=assertReplaceable(file);
  if(!actual||!expected.ino||actual.ino!==expected.ino||actual.dev!==expected.dev||actual.birth!==expected.birth||actual.canonical!==expected.canonical){
   throw new Error('Файл проекта изменился');
  }
  fs.renameSync(tmp,file);
  return;
 }
 // A hard link publishes complete bytes without overwriting a concurrent
 // destination. Reserving an empty public file cannot provide that guarantee.
 try{fs.linkSync(tmp,file);}
 catch(error){
  const code=/** @type {NodeJS.ErrnoException} */ (error).code;
  if(code==='EEXIST')throw new Error('Файл проекта уже существует',{cause:error});
  // On exFAT, Windows can report ERROR_INVALID_FUNCTION as EISDIR even
  // though the source is a staged file and the destination is absent.
  const unsupportedExfatLink=code==='EISDIR'&&process.platform==='win32'&&!exists(file);
  if(unsupportedExfatLink||code&&['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV'].includes(code))throw new Error('Это расположение не поддерживает безопасное создание файла проекта',{cause:error});
  throw error;
 }
}
/** @template T @param {string} file @param {(temporary: string) => T} operation @returns {T} */
function withProjectTemp(file,operation){
 const directory=fs.mkdtempSync(path.join(path.dirname(file),'.nocturne-'));
 const tmp=path.join(directory,'project.tmp');
 try{return operation(tmp);}
 finally{cleanupProjectTemp(directory,tmp);}
}
/** @param {string} directory @param {string} tmp */
function cleanupProjectTemp(directory,tmp){
  for(const suffix of ['','-journal','-wal','-shm']){
   try{fs.unlinkSync(tmp+suffix);}catch(error){if(/** @type {NodeJS.ErrnoException} */ (error).code!=='ENOENT')console.warn('Project temporary cleanup failed');}
  }
  try{fs.rmdirSync(directory);}catch{console.warn('Project temporary directory cleanup failed');}
}
/** @template T @param {string} file @param {(temporary: string) => Promise<T>} operation @returns {Promise<T>} */
async function withProjectTempAsync(file,operation){
 const directory=await fs.promises.mkdtemp(path.join(path.dirname(file),'.nocturne-'));
 const tmp=path.join(directory,'project.tmp');
 try{return await operation(tmp);}
 finally{cleanupProjectTemp(directory,tmp);}
}
module.exports={exists,encryptedFile,sameFile,assertReplaceable,publishCopy,withProjectTemp,withProjectTempAsync};
