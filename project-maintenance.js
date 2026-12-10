'use strict';
const fs=require('node:fs');
const path=require('node:path'),os=require('node:os');
const {randomBytes}=require('node:crypto');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {ProjectStoreV3,newProjectV3}=require('./storage-v3');
const {assertReplaceable}=require('./project-files');

function sameIdentity(expected,file){
 const current=assertReplaceable(file,false);
 return current&&current.ino!==0n&&current.ino===expected.ino&&current.dev===expected.dev&&
  current.birth===expected.birth&&current.canonical===expected.canonical;
}
function optimizeProject(project){
 const file=project.path;
 const oldSize=fs.statSync(file,{bigint:true}).size;
 const space=fs.statfsSync(file,{bigint:true});
 if(space.bavail*space.bsize<oldSize*2n+16n*1024n*1024n)throw Error('Для оптимизации проекта недостаточно свободного места');
 const beforeFree=project.db.prepare('PRAGMA freelist_count').get().freelist_count;
 project.db.exec('VACUUM');
 if(project.db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Проверка структуры проекта не пройдена');
 const afterFree=project.db.prepare('PRAGMA freelist_count').get().freelist_count;
 return {released:Number(oldSize-fs.statSync(file,{bigint:true}).size),beforeFree,afterFree};
}
function perform(job){
 const password=job.key?Buffer.from(job.key.buffer,job.key.byteOffset,job.key.byteLength):null;
 const target=job.targetKey?Buffer.from(job.targetKey.buffer,job.targetKey.byteOffset,job.targetKey.byteLength):null;
 let project;
 try{
  if(!sameIdentity(job.identity,job.file))throw Error('Файл проекта изменился');
  project=new ProjectStoreV3(job.file,password);
  if(!sameIdentity(job.identity,job.file)||project.projectId()!==job.projectId||project.revision()!==job.revision)throw Error('Файл проекта изменился');
  if(job.type==='copy'){
   const cancelled=job.cancelled?new Int32Array(job.cancelled):null;
   project.makeCopy(job.destination,target,()=>{if(cancelled&&Atomics.load(cancelled,0))throw Error('Операция с проектом отменена');});
   return {};
  }
  return optimizeProject(project);
 }finally{project?.close();password?.fill(0);target?.fill(0);}
}
function resultFor(job){
 try{return {value:perform(job)};}
 catch(error){return {error:String(error.message),code:error.code};}
}
function runMaintenance(job){
 return new Promise((resolve,reject)=>{
  let result;
  const exited=code=>{
   if(code!==0||!result)return reject(Error('Не удалось выполнить действие'));
   if(result.error)reject(Object.assign(Error(result.error),{code:result.code}));
   else resolve(result.value);
  };
  if(process.type==='browser'){
   // A utility process runs the packaged ASAR entry with Electron's loader.
   const child=require('electron').utilityProcess.fork(__filename,[],{serviceName:'Nocturne project maintenance'});
   child.once('spawn',()=>child.postMessage({...job,cancelled:null}));
   child.once('message',message=>{result=message;child.postMessage('exit');});
   child.once('exit',exited);
  }else{
   const worker=new Worker(__filename,{workerData:job});
   worker.once('error',reject);
   worker.once('message',message=>{result=message;});
   worker.once('exit',exited);
  }
 });
}
async function verifyMaintenanceRuntime(){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-worker-check-'));
 const file=path.join(folder,'synthetic.ns'),key=randomBytes(32);
 let project;
 try{
  newProjectV3(file,{password:key});
  project=new ProjectStoreV3(file,key);
  const job={type:'optimize',file,key,identity:assertReplaceable(file,false),projectId:project.projectId(),revision:project.revision()};
  project.close();project=null;
  const result=await runMaintenance(job);
  if(result.afterFree!==0)throw Error('Packaged project maintenance check failed');
  project=new ProjectStoreV3(file,key);
  if(project.projectId()!==job.projectId)throw Error('Packaged project identity changed');
 }finally{
  project?.close();key.fill(0);
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
}
if(process.type==='utility'&&process.parentPort){
 process.parentPort.once('message',({data})=>{
  process.parentPort.once('message',event=>{if(event.data==='exit')process.exit(0);});
  process.parentPort.postMessage(resultFor(data));
 });
}else if(isMainThread)module.exports={runMaintenance,sameIdentity,optimizeProject,verifyMaintenanceRuntime};
else parentPort.postMessage(resultFor(workerData));
