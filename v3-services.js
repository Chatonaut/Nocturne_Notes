'use strict';
// Local file import and verified copies. The only network request is the fixed
// public release API, explicitly invoked or enabled by the user.
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const {escapeText,MAX_HTML}=require('./content-policy');
const {parseDocx,MAX_DOCX_FILE}=require('./docx-import');
/** @typedef {{file:string, format:'txt'|'docx', folderName:string|null, folderId:string|null, stat:import('node:fs').BigIntStats}} ImportFile */
/** @typedef {{files:ImportFile[], skipped:number, bytes:number}} ImportPlan */
/** @typedef {{title:string, html:string, folderName:string|null, folderId:string|null}} ImportedNote */
/** @typedef {{choice:'auto'|'windows-1251', stopped:()=>boolean, progress:(data:{imported:number,failed:number,processed:number,total:number})=>void}} ImportOptions */
function readPreferences(file){
 let bytes;
 try{bytes=fs.readFileSync(file);}
 catch(error){if(error.code==='ENOENT')return {};throw error;}
 try{
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))return parsed;
 }catch(error){if(!(error instanceof SyntaxError)&&error.code!=='ERR_ENCODING_INVALID_ENCODED_DATA')throw error;}
 const backup=file+'.corrupt-'+crypto.randomUUID()+'.bak';
 fs.writeFileSync(backup,bytes,{flag:'wx',flush:true});
 return {};
}
function exportBaseName(value,fallback){
 const cleaned=String(value).toWellFormed().replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/[.\s]+$/u,'');
 const reserved=/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/iu;
 let name=reserved.test(cleaned.split('.',1)[0].trimEnd())?'_':'';
 for(const {segment} of new Intl.Segmenter().segment(cleaned)){
  if(name.length+segment.length>65)break;
  name+=segment;
 }
 return name.replace(/[.\s]+$/u,'')||fallback;
}
const MAX_FILE=10*1024*1024,MAX_TOTAL=100*1024*1024,MAX_COUNT=1000;
const samePath=(a,b)=>{const normalize=value=>{const resolved=path.resolve(value);if(process.platform!=='win32')return resolved;return resolved.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\/,'').toLowerCase();};return normalize(a)===normalize(b);};
function safeDir(dir){
 const stat=fs.lstatSync(dir);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe directory');
 const resolved=fs.realpathSync.native(dir);
 if(!samePath(resolved,dir))throw Error('Unsafe directory');
 return resolved;
}
const sameImportFile=(a,b)=>a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev&&a.size===b.size&&
 a.birthtimeNs===b.birthtimeNs&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
/** @param {string[]} inputs @param {'files'|'folder'} mode @param {string|null} folderId @returns {ImportPlan} */
function listTxt(inputs,mode,folderId){
 /** @type {ImportFile[]} */
 const files=[];
 let skipped=0,bytes=0;
 /** @param {string} file @param {string|null} folderName */
 const add=(file,folderName=null)=>{
  const ext=path.extname(file).toLowerCase();if(!['.txt','.docx'].includes(ext)||path.basename(file).startsWith('.')){skipped++;return;}
  try{
   const stat=fs.lstatSync(file,{bigint:true}),limit=ext==='.docx'?MAX_DOCX_FILE:MAX_FILE;
   if(!stat.isFile()||stat.isSymbolicLink()||stat.ino===0n||stat.size>BigInt(limit)){skipped++;return;}
   const resolved=fs.realpathSync.native(file);
   if(!samePath(resolved,file)){skipped++;return;}
   const size=Number(stat.size);
   if(files.length>=MAX_COUNT||bytes+size>MAX_TOTAL)throw Error('Import limit');
   files.push({file:resolved,format:ext==='.docx'?'docx':'txt',folderName,folderId,stat});bytes+=size;
  }catch(e){if(e.message==='Import limit')throw e;skipped++;}
 };
 if(mode==='files'){for(const file of inputs)add(file);}
 else{
  const root=safeDir(inputs[0]),entries=fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));
  for(const e of entries){if(e.name.startsWith('.')||e.isSymbolicLink()){skipped++;continue;}const file=path.join(root,e.name);
   if(e.isFile())add(file);
   else if(e.isDirectory()){
    try{safeDir(file);}catch{skipped++;continue;}
    for(const child of fs.readdirSync(file,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){if(child.isFile()&&!child.name.startsWith('.')&&!child.isSymbolicLink())add(path.join(file,child.name),e.name);else skipped++;}
   }else skipped++;
  }
 }
 return {files,skipped,bytes};
}
function decode(bytes,choice='auto'){
 const utf8bom=bytes.length>=3&&bytes[0]===239&&bytes[1]===187&&bytes[2]===191;
 let encoding='utf-8',text;
 if(bytes.length>=2&&bytes[0]===255&&bytes[1]===254)encoding='utf-16le';
 else if(bytes.length>=2&&bytes[0]===254&&bytes[1]===255)encoding='utf-16be';
 else if(!utf8bom&&choice==='windows-1251')encoding='windows-1251';
 try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes);}
 catch(e){
  if(encoding!=='utf-8'||utf8bom||choice!=='auto')throw e;
  text=new TextDecoder('windows-1251',{fatal:true}).decode(bytes);
  if(!/[\u0400-\u04ff]/u.test(text))throw Error('Unsupported TXT encoding');
 }
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/u.test(text))throw Error('Binary or invalid TXT');return text;
}
function textImport(buffer,choice){
 const content=decode(buffer,choice).replace(/\r\n?/g,'\n');
 if(content.length>MAX_HTML)throw Error('HTML limit');
 return {html:'<p>'+escapeText(content).replaceAll('\n','</p><p>')+'</p>',warnings:0};
}
/** @param {ImportFile} entry @param {ImportOptions['choice']} choice */
async function readImportEntry(entry,choice){
 const {file,stat,format,folderName,folderId}=entry;
 if(!samePath(fs.realpathSync.native(file),file))throw Error('File changed');
 const fd=await fsp.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 let buffer;
 try{
  const opened=await fd.stat({bigint:true}),named=await fsp.lstat(file,{bigint:true});
  if(!opened.isFile()||!named.isFile()||named.isSymbolicLink()||!sameImportFile(opened,named)||!sameImportFile(opened,stat))throw Error('File changed');
  buffer=Buffer.alloc(Number(opened.size)+1);let used=0;
  while(used<buffer.length){const {bytesRead}=await fd.read(buffer,used,buffer.length-used,used);if(!bytesRead)break;used+=bytesRead;}
  const after=await fd.stat({bigint:true}),finalName=await fsp.lstat(file,{bigint:true});
  if(used!==Number(opened.size)||!sameImportFile(after,opened)||!finalName.isFile()||finalName.isSymbolicLink()||
   !sameImportFile(after,finalName)||!samePath(fs.realpathSync.native(file),file))throw Error('File changed');
  const title=path.basename(file,path.extname(file));if(!title||title.length>250)throw Error('Title limit');
  const input=buffer.subarray(0,used),parsed=format==='docx'?parseDocx(input):textImport(input,choice);
  if(parsed.html.length>MAX_HTML)throw Error('HTML limit');
  return {title,html:parsed.html,warnings:parsed.warnings,folderName,folderId};
 }finally{buffer?.fill(0);await fd.close();}
}
/** @param {{importTxtBatch:(entries:ImportedNote[])=>number}} store @param {ImportPlan} plan @param {ImportOptions} options */
async function importTxt(store,plan,{choice,stopped,progress}){
 let imported=0,failed=0,unsupported=0,cancelled=false,batch=[],size=0,error=null;
 const flush=()=>{if(batch.length){imported+=store.importTxtBatch(batch);batch=[];size=0;}};
 for(let i=0;i<plan.files.length;i++){
  if(stopped()){cancelled=true;break;}
  let entry;
  try{entry=await readImportEntry(plan.files[i],choice);}catch{failed++;}
  if(stopped()){cancelled=true;break;}
  try{if(entry){unsupported+=Number(entry.warnings)||0;delete entry.warnings;if(batch.length&&(batch.length>=25||size+entry.html.length*2>16*1024*1024))flush();batch.push(entry);size+=entry.html.length*2;}if(batch.length>=25)flush();}
  catch(e){error=String(e.message).slice(0,200);batch=[];break;}
  progress({imported,failed,processed:i+1,total:plan.files.length});
  if(i%10===0)await new Promise(resolve=>setImmediate(resolve));
 }
 if(!cancelled&&!error&&!stopped()){try{flush();}catch(e){error=String(e.message).slice(0,200);}}
 else if(stopped())cancelled=true;
 return {imported,failed,skipped:plan.skipped,cancelled,error,unsupported};
}
function backupIdentity(file){
 const st=fs.lstatSync(file,{bigint:true});if(!st.isFile()||st.isSymbolicLink()||st.ino===0n)return null;
 return crypto.createHash('sha256').update([st.dev,st.ino,st.birthtimeNs].join(':')).digest('hex');
}
function backupProject(store,dir,copy=null){
 // Backup must not silently include unfinished Quick Capture input.
 if(store.captureHasData())throw Error('Finish or discard the Quick Capture draft before backup');
 dir=safeDir(dir);const name=path.basename(store.path,'.ns').replace(/[^a-z0-9\u0400-\u04ff _-]/gi,'_').slice(0,50)||'Project';
 const stamp=new Date().toISOString().replace(/[:.]/g,'-'),file=path.join(dir,name+'_'+stamp+'_'+crypto.randomUUID()+'.ns');
 const revision=store.revision();
 const record=()=>{
  const identity=backupIdentity(file);if(!identity)throw Error('Cannot identify completed backup');
  return {file,identity,at:Date.now(),revision,encrypted:store.encrypted};
 };
 if(copy)return copy(file).then(record);
 store.copyTo(file,{overwrite:false});return record();
}
function deleteOwnedBackup(entry,dir){
 if(!entry||typeof entry.file!=='string'||typeof entry.identity!=='string'||!samePath(path.dirname(entry.file),dir)||!/_([0-9a-f-]{36})\.ns$/i.test(entry.file))return false;
 const st=fs.lstatSync(entry.file,{throwIfNoEntry:false});if(!st)return true;
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!samePath(fs.realpathSync.native(entry.file),entry.file)||backupIdentity(entry.file)!==entry.identity)return false;
 fs.unlinkSync(entry.file);return true;
}
const UPDATE_URL='https://api.github.com/repos/Chatonaut/Nocturne_Notes/releases/latest';
const RELEASE_ROOT='https://github.com/Chatonaut/Nocturne_Notes/releases/tag/';
function parseVersion(tag){const m=/^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(tag);return m?m.slice(1).map(Number):null;}
function updateResult(data,current,portable){
 if(!data||data.draft!==false||data.prerelease!==false||typeof data.tag_name!=='string'||!Array.isArray(data.assets))throw Error('Invalid release');
 const version=parseVersion(data.tag_name),present=parseVersion(current.split('-')[0]);
 if(!version||!present)throw Error('Invalid release version');
 const expected=portable?'Nocturne Notes Portable.exe':'Nocturne Notes Setup.exe';
 // GitHub publication may normalize spaces to dots; accept only the
 // exact official filenames, not arbitrary executable assets.
 const names=new Set([expected,expected.replaceAll(' ','.')]);
 if(!data.assets.some(a=>names.has(a?.name)&&Number.isSafeInteger(a.size)&&a.size>1000000))throw Error('Expected release executable is missing');
 let compare=0;for(let i=0;i<3;i++){if(version[i]!==present[i]){compare=version[i]-present[i];break;}}
 return {tag:data.tag_name,available:compare>0||compare===0&&current.includes('-'),notes:typeof data.body==='string'?data.body.slice(0,2000):'',url:RELEASE_ROOT+data.tag_name};
}
let updatePromise=null,updateCache=null,etag=null;
function checkUpdate(current,portable){
 if(updatePromise)return updatePromise;
 updatePromise=(async()=>{
  const headers={'User-Agent':'Nocturne-Notes','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};if(etag)headers['If-None-Match']=etag;
  const res=await fetch(UPDATE_URL,{headers,redirect:'error',signal:AbortSignal.timeout(10000)});
  if(res.status===304&&updateCache)return updateCache;
  if(!res.ok)throw Error('Update check: HTTP '+res.status);
  let size=0;const chunks=[];for await(const chunk of res.body){size+=chunk.byteLength;if(size>1024*1024)throw Error('Release response too large');chunks.push(Buffer.from(chunk));}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8')),result=updateResult(data,current,portable);
  etag=res.headers.get('etag');updateCache=result;return result;
 })().finally(()=>{updatePromise=null;});return updatePromise;
}
module.exports={decodeTxt:decode,listTxt,importTxt,safeDir,backupIdentity,backupProject,deleteOwnedBackup,checkUpdate,updateResult,readPreferences,exportBaseName};
