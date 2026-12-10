'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync,execFileSync}=require('node:child_process');

const fixture=Array.from({length:600},(_,i)=>({
 title:`Project note ${String(i+1).padStart(3,'0')}`,
 html:`<p>${i%4?'Quarterly plan':'План квартала'} <strong>needle</strong> ${i+1}. ${'Review milestones and record the next decision. '.repeat(14)}</p><ul><li>Sample checklist item</li></ul>`
}));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function measureRenderer(root,profile,noteCount=600){
 const {app,BrowserWindow}=require('electron');
 app.setPath('userData',profile);
 require(path.join(root,'main.js'));
 await app.whenReady();
 let window,timing;
 for(let i=0;i<200;i++){
  window=BrowserWindow.getAllWindows()[0];
  try{if(window?.isVisible())timing=JSON.parse(fs.readFileSync(path.join(profile,'startup-timing.json'),'utf8'));}catch{}
  if(timing)break;
  await delay(50);
 }
 assert.ok(timing,'Editor did not report a visible first frame');
 const js=code=>window.webContents.executeJavaScript(code);
 const measures=await js(`(async()=>{
  document.querySelector('#search-toggle').click();document.querySelector('[data-search-scope=project]').click();
  const search=document.querySelector('#search-query');const sample=()=>{
   const t=performance.now();search.value='needle';search.dispatchEvent(new Event('input',{bubbles:true}));return performance.now()-t;
  };
  const firstSearchMs=sample();search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));const warmSearchMs=sample();
  if(document.querySelectorAll('.note-row').length!==${noteCount})throw Error('Incomplete project-search result');
  document.querySelector('#search-close').click();
  const editor=document.querySelector('#editor');
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));
  const edit=async()=>{
   const before=performance.now();
   editor.firstElementChild.append(' synthetic edit');
   editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
   const inputMs=performance.now()-before;
   await frame();
   return {inputMs,frameMs:performance.now()-before};
  };
  const editAfterSearch=await edit();
  const note=document.querySelector('.note-row:not(.active)');
  if(!note?.dataset.id)throw Error('No second note available for the switching benchmark');
  const targetId=note.dataset.id;
  const t=performance.now();note.click();
  while(document.querySelector('.note-row.active')?.dataset.id!==targetId){
   // Switching after a dirty edit includes committing the recovery and
   // database writes. Give a busy hosted runner time to complete both.
   if(performance.now()-t>12000)throw Error('Note switching timed out after saving the edited note');
   await frame();
  }
  const noteSwitchMs=performance.now()-t;
  // The historical sequence also includes the pending layout and paint from
  // closing search. Report it alongside a separate edit in a settled editor.
  await frame();await frame();
  const settledEdit=await edit();
  return {firstSearchMs,warmSearchMs,editFrameMs:editAfterSearch.frameMs,editAfterSearchInputMs:editAfterSearch.inputMs,
   settledEditFrameMs:settledEdit.frameMs,settledEditInputMs:settledEdit.inputMs,noteSwitchMs};
 })()`);
 return {...measures,startupMs:timing.electronProcessToShownMs,backendMs:timing.backendReadyMs,
  workingSetMiB:app.getAppMetrics().reduce((total,row)=>total+(row.memory?.workingSetSize||0),0)/1024,electron:process.versions.electron};
}

function setup(root,folder){
 const current=fs.existsSync(path.join(root,'storage-v3.js'));
 const storage=require(path.join(root,current?'storage-v3.js':'storage.js'));
 const Store=current?storage.ProjectStoreV3:storage.ProjectStore;
 const project=path.join(folder,'plain.ns'),protectedFile=path.join(folder,'protected.ns');
 const password=crypto.createHash('sha256').update('Nocturne benchmark synthetic only').digest();
 let store;
 try{
  if(current){storage.newProjectV3(project,fixture);storage.newProjectV3(protectedFile,{password,notes:fixture.slice(0,2)});}
  else{storage.newProject(project,fixture);storage.newProject(protectedFile,fixture.slice(0,2),password);}
  const openStart=performance.now();store=new Store(project);assert.equal(store.snapshot().notes.length,600);
  const openSnapshotMs=performance.now()-openStart;store.close();store=new Store(protectedFile,password);
  const insertStart=performance.now();for(let i=0;i<30;i++)store.addNote('Synthetic insert '+i);
  const insertProtectedMs=performance.now()-insertStart;
  fs.writeFileSync(path.join(folder,'preferences.json'),JSON.stringify({lastProject:project,settings:{restoreLastProject:true,language:'en',theme:'dark'}}));
  return {openSnapshotMs,insertProtectedMs};
 }finally{store?.close();password.fill(0);}
}

function measureAll(args){
 const [v25,v30,out,option]=args;
 if(!v25||!v30||!out||option&&option!=='--backend-only')throw Error('Usage: node scripts/benchmark-v31.js SOURCE_2.5 SOURCE_3.0 REPORT.json [--backend-only]');
 const app=path.resolve(__dirname,'..'),sources=[v25,v30,app].map(root=>path.resolve(root));
 const electron=option?null:require('electron');
 const guiEnvironment={...process.env};delete guiEnvironment.ELECTRON_RUN_AS_NODE;
 const result={at:new Date().toISOString(),os:os.release(),cpu:os.cpus()[0].model,ramBytes:os.totalmem(),node:process.versions.node,
  fixture:{notes:fixture.length,sha256:crypto.createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),query:'needle'},
  rounds:2,renderer:option?'NOT RUN':'scheduled',sources:sources.map(root=>({version:require(path.join(root,'package.json')).version,
   sha:(()=>{try{return execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{return null;}})(),samples:[]}))};
 for(let round=0;round<result.rounds;round++){
  for(const slot of round?[2,1,0]:[0,1,2]){
   const folder=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-bench-'));
   try{
    const sample=setup(sources[slot],folder);
    if(electron){
     const attempts=[];
     for(let attempt=0;attempt<2;attempt++){
      // Discard first-frame data from the previous attempt, if any.
      fs.rmSync(path.join(folder,'startup-timing.json'),{force:true});
      const proc=spawnSync(electron,[__filename,'--renderer',sources[slot],folder],{cwd:sources[slot],env:guiEnvironment,encoding:'utf8',timeout:45000,windowsHide:true});
      const row=proc.stdout?.split(/\r?\n/).find(line=>line.startsWith('BENCH '));
      if(row&&proc.status===0){
       Object.assign(sample,JSON.parse(row.slice(6)));
       break;
      }
      const detail=proc.error?.message||proc.stderr?.trim().split(/\r?\n/).filter(line=>line.trim()).slice(-8).join('\n')||'No stderr';
      attempts.push({exitStatus:proc.status,signal:proc.signal,detail});
      console.error(`Renderer benchmark ${result.sources[slot].version}, round ${round+1}, attempt ${attempt+1}: ${detail}`);
      if(attempt===0){
       // Retake the sample from the same initial state after a failed attempt.
       fs.rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:100});
       fs.mkdirSync(folder);
       setup(sources[slot],folder);
      }
     }
     if(attempts.length)sample.rendererFailedAttempts=attempts;
     if(attempts.length===2)sample.rendererError='Renderer failed on both attempts';
    }
    result.sources[slot].samples.push(sample);
   }finally{fs.rmSync(folder,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
  }
 }
 if(electron)result.renderer=result.sources.every(entry=>entry.samples.every(sample=>!sample.rendererError))?'PASS':'INCOMPLETE';
 fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
 console.log(`Benchmark data written to ${out}`);
 if(electron&&result.renderer!=='PASS')process.exitCode=1;
}

if(process.argv[2]==='--renderer'){
 const noteCount=process.argv[5]===undefined?600:Number(process.argv[5]);
 assert.ok(Number.isInteger(noteCount)&&noteCount>1&&noteCount<=600);
 measureRenderer(process.argv[3],process.argv[4],noteCount).then(result=>{
  console.log('BENCH '+JSON.stringify(result));require('electron').app.exit(0);
 },error=>{console.error(error);require('electron').app.exit(1);});
}else measureAll(process.argv.slice(2));
