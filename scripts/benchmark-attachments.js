'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {monitorEventLoopDelay,performance}=require('node:perf_hooks');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {ProjectStoreV3,newProjectV3}=require('../storage-v3');
const attachments=require('../attachments');
const {saveTo}=require('../attachment-files');
const {runMaintenance}=require('../project-maintenance');
const {assertReplaceable}=require('../project-files');
const {importTxt,listTxt}=require('../v3-services');
const {docx}=require('../tests/docx-fixtures');

const source=path.resolve(__dirname,'..'),electron=require('electron');
const notes=Array.from({length:120},(_,index)=>({
 id:'sample-'+index,title:'Synthetic note '+index,
 html:'<p>Review <strong>needle</strong> and update the proposal.</p>'.repeat(index%4+1)
}));
const environment={...process.env};delete environment.ELECTRON_RUN_AS_NODE;
const elapsed=async operation=>{
 const start=performance.now(),value=await operation();return {ms:performance.now()-start,value};
};
async function timedOperation(operation){
 const histogram=monitorEventLoopDelay({resolution:10});
 const settle=()=>new Promise(resolve=>setTimeout(resolve,25));
 histogram.enable();
 try{
  await settle();
  histogram.reset();
  const result=await elapsed(operation);
  await settle();
  return {...result,loopDelayMs:histogram.max/1e6};
 }finally{histogram.disable();}
}
async function measureImport(profile,key){
 const input=[];
 const word=docx();
 for(let i=0;i<3;i++){
  const textPath=path.join(profile,'text-'+i+'.txt'),wordPath=path.join(profile,'word-'+i+'.docx');
  fs.writeFileSync(textPath,'Синтетическая заметка. Synthetic note.\n'.repeat(12));
  fs.writeFileSync(wordPath,word);
  input.push(textPath,wordPath);
 }
 const project=path.join(profile,'import.ns');
 newProjectV3(project,{notes,password:key});
 const store=new ProjectStoreV3(project,key);
 try{
  const run=await timedOperation(()=>importTxt(store,listTxt(input,'files',null),{choice:'auto',stopped:()=>false,progress:()=>{}}));
  assert.equal(run.value.imported,input.length,run.value.error);
  return {files:input.length,ms:run.ms,loopDelayMs:run.loopDelayMs};
 }finally{store.close();}
}
async function sample(profile,includeAttachments,encrypted){
 const project=path.join(profile,'sample.ns'),key=encrypted?Buffer.from('Synthetic benchmark only'):null;
 newProjectV3(project,{notes,password:key});
 let store=new ProjectStoreV3(project,key);
 const signal=new AbortController().signal;
 const result={includeAttachments,encrypted,notes:notes.length};
 try{
  if(includeAttachments){
   const file=path.join(profile,'synthetic.txt');
   fs.writeFileSync(file,Buffer.concat(Array.from({length:1024},(_,i)=>createHash('sha256').update(String(i)).digest())));
   const added=await elapsed(async()=>{
    for(const note of notes.slice(0,4))await attachments.addFile(store,note.id,file,signal);
   });
   result.addMs=added.ms;
   const list=attachments.list(store.db,notes[0].id);
   result.uniqueBytes=list.used;result.logicalBytes=list.used*4;
   const blob=attachments.attachment(store.db,notes[0].id,list.files[0].id);
   result.extractMs=(await elapsed(()=>saveTo(store.db,blob,path.join(profile,'export.txt'),signal))).ms;
   const deleted=path.join(profile,'removed.txt');
   fs.writeFileSync(deleted,Buffer.alloc(640*1024,0x61));
   const last=notes.at(-1).id;
   await attachments.addFile(store,last,deleted,signal);
   attachments.remove(store,last,attachments.list(store.db,last).files[0].id);
  }
  result.snapshotMs=(await elapsed(()=>store.snapshot())).ms;
  const metadataStart=performance.now();store.createTag('Benchmark');result.metadataMs=performance.now()-metadataStart;
  const updated=notes[0],saveStart=performance.now();store.updateNote({...updated,title:'Synthetic edited',editGeneration:0});result.saveMs=performance.now()-saveStart;
  result.import=await measureImport(profile,key);
  const identity=assertReplaceable(project,false),job={file:project,key,identity,projectId:store.projectId(),revision:store.revision()};
  if(includeAttachments){store.close();store=null;}
  const copyTo=(destination,targetKey)=>store?store.makeCopy(destination,targetKey):
   runMaintenance({...job,type:'copy',destination,targetKey,cancelled:new SharedArrayBuffer(4)});
  const backup=await timedOperation(()=>copyTo(path.join(profile,'backup.ns'),key));
  result.backupMs=backup.ms;result.backupLoopDelayMs=backup.loopDelayMs;
  const replacement=Buffer.from('Benchmark replacement key');
  try{
   const rekey=await timedOperation(()=>copyTo(path.join(profile,'rekey.ns'),replacement));
   result.protectionMs=rekey.ms;result.protectionLoopDelayMs=rekey.loopDelayMs;
  }finally{replacement.fill(0);}
  if(store){store.close();store=null;}
  const optimized=await timedOperation(()=>runMaintenance({...job,type:'optimize'}));
  result.optimizeMs=optimized.ms;Object.assign(result,optimized.value);
  result.optimizeLoopDelayMs=optimized.loopDelayMs;
  const before=process.cpuUsage();await new Promise(resolve=>setTimeout(resolve,400));
  result.idleCPUUs=Object.values(process.cpuUsage(before)).reduce((a,b)=>a+b,0);result.backendRSS=process.memoryUsage().rss;
 }finally{store?.close();key?.fill(0);}
 if(!encrypted){
  const attempts=[];
  for(let attempt=1;attempt<=2;attempt++){
   const uiProfile=path.join(profile,'renderer-'+attempt);
   fs.mkdirSync(uiProfile);
   // A failed renderer may have saved its edit. Each attempt starts with
   // the same project bytes and an isolated preference and recovery state.
   const uiProject=path.join(uiProfile,'sample.ns');
   fs.copyFileSync(project,uiProject);
   fs.writeFileSync(path.join(uiProfile,'preferences.json'),JSON.stringify({lastProject:uiProject,settings:{restoreLastProject:true,language:'en',theme:'dark'}}));
   const proc=spawnSync(electron,[path.join(__dirname,'benchmark-v31.js'),'--renderer',source,uiProfile,String(notes.length)],{
    cwd:source,env:environment,encoding:'utf8',timeout:45000,windowsHide:true
   });
   const row=proc.stdout?.split(/\r?\n/).find(line=>line.startsWith('BENCH '));
   if(row&&proc.status===0){result.renderer=JSON.parse(row.slice(6));break;}
   const detail=proc.error?.message||proc.stderr?.trim().split(/\r?\n/).filter(line=>line.trim()).slice(-8).join('\n')||'No stderr';
   attempts.push({exitStatus:proc.status,signal:proc.signal,detail});
   console.error(`Attachment renderer, attachments=${includeAttachments}, attempt ${attempt}: ${detail}`);
  }
  if(attempts.length)result.rendererFailedAttempts=attempts;
  if(attempts.length===2)result.rendererError='Renderer failed on both attempts';
 }
 return result;
}
async function run(){
 const output=path.resolve(process.argv[2]);
 const results=[];
 for(let round=0;round<2;round++)for(const encrypted of [false,true])for(const include of round?[true,false]:[false,true]){
  const profile=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'nocturne-benchmark-attachments-'));
  try{results.push({round:round+1,...await sample(profile,include,encrypted)});}
  finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 }
 fs.writeFileSync(output,JSON.stringify({system:os.release(),cpu:os.cpus()[0]?.model,ram:os.totalmem(),
  node:process.versions.node,commit:process.env.GITHUB_SHA,results},null,2)+'\n');
 console.log('Windows attachment measurements saved');
 if(results.some(result=>result.rendererError))process.exitCode=1;
}
run().catch(error=>{console.error(error);process.exitCode=1;});
