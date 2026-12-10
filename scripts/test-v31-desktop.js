'use strict';
const {app,BrowserWindow,dialog,globalShortcut,powerMonitor}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {newProjectV3,ProjectStoreV3}=require('../storage-v3');

const profile=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v31-desktop-'));
const file=path.join(profile,'synthetic.ns');
const shots=path.join(__dirname,'../ui-review');
fs.mkdirSync(shots,{recursive:true});
newProjectV3(file,[{id:'a',title:'First',html:'<p>needle one</p>'},{id:'b',title:'Second',html:'<p>needle two</p>'}]);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({lastProject:file,settings:{restoreLastProject:true,language:'en',theme:'dark'}}));
app.setPath('userData',profile);
require('../main');

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(check,label){
 for(let i=0;i<150;i++){try{if(await check())return;}catch{}await delay(70);}
 throw Error('Timeout: '+label);
}
async function run(){
 await app.whenReady();
 const window=BrowserWindow.getAllWindows()[0];
 const js=code=>window.webContents.executeJavaScript(code);
 const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const row=id=>`.note-row[data-id="${id}"]`;
 const action='[data-note-action="read-only"]';
 const shown=()=>js("!document.querySelector('#note-menu').hidden");
 const glyph=id=>js(`document.querySelector(${JSON.stringify(row(id)+' .note-document-icon use')}).getAttribute('href')`);
 const menu=async(id,keyboard=false)=>{
  await js(`(()=>{const row=document.querySelector(${JSON.stringify(row(id))});row.focus();row.dispatchEvent(${keyboard?"new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true})":"new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,clientX:150,clientY:120})"});})()`);
  await wait(shown,'note context menu');
 };
 const snapshot=()=>js('window.nocturneNotes.bootstrap().then(b=>b.project)');
 const shot=async name=>{await delay(140);fs.writeFileSync(path.join(shots,name+'.png'),(await window.webContents.capturePage()).toPNG());};
 await wait(()=>window.isVisible()&&js("document.querySelectorAll('.note-row').length===2"),'first frame');
 const registerShortcut=globalShortcut.register;
 const rejectShortcut=pattern=>assert.rejects(js("window.nocturneNotes.updateSettings({showShortcut:true,showAccelerator:'Ctrl+Alt+X'})"),pattern);
 globalShortcut.register=()=>false;
 try{await rejectShortcut(/Could not register shortcut: Ctrl\+Alt\+X/);}finally{globalShortcut.register=registerShortcut;}
 const startSlot=await js("(()=>{const r=document.querySelector('.note-row[data-id=b] .note-document-icon').getBoundingClientRect();return [r.width,r.height];})()");
 assert.equal(await glyph('b'),'#i-note');
 await menu('b',true);
 assert.equal(await js('document.activeElement.closest("#note-menu")?.id'),'note-menu');
 await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))");
 assert.equal(await js("document.querySelector('[data-note-action=rename]').nextElementSibling.dataset.noteAction"),'read-only');
 assert.equal(await js(`document.querySelector(${JSON.stringify(action)}).textContent.trim()`),'Read-only');
 await shot('31-read-only-action-en-dark');
 await click(action);await wait(async()=>await glyph('b')==='#i-note-lock','locked row icon');
 assert.equal(await js("document.querySelector('#editor').isContentEditable"),true);
 assert.deepEqual(await js("(()=>{const r=document.querySelector('.note-row[data-id=b] .note-document-icon').getBoundingClientRect();return [r.width,r.height];})()"),startSlot);
 await click(row('b'));await wait(()=>js("document.querySelector('#editor').contentEditable==='false'"),'read-only editor');
 assert.equal(await js("document.querySelector('#note-title').readOnly"),true);
 assert.equal(await js("document.querySelector('#editor').getAttribute('aria-readonly')"),'true');
 const guarded=(await snapshot()).notes.find(note=>note.id==='b');
 assert.equal(guarded.readOnly,true);
 await assert.rejects(js("window.nocturneNotes.updateNote({id:'b',title:'Rejected',html:'<p>Rejected</p>',editGeneration:1})"),/read-only/i);
 await assert.rejects(js("window.nocturneNotes.saveRecoveryDraft({id:'b',title:'Rejected',html:'<p>Rejected</p>',editGeneration:1})"),/read-only/i);
 await assert.rejects(js("window.nocturneNotes.deleteNote('b')"),/read-only/i);
 const exportPath=path.join(profile,'read-only.txt'),showSave=dialog.showSaveDialog;
 dialog.showSaveDialog=async()=>({canceled:false,filePath:exportPath});
 try{
  assert.equal(await js("window.nocturneNotes.exportNote('b','txt')"),exportPath);
  assert.match(fs.readFileSync(exportPath,'utf8'),/needle two/);
 }finally{dialog.showSaveDialog=showSave;}
 await js(`(()=>{const e=document.querySelector('#editor');e.focus(); const r=document.createRange();r.selectNodeContents(e.firstElementChild);getSelection().removeAllRanges();getSelection().addRange(r);
  for(const type of ['insertText','insertFromPaste','deleteByCut','insertCompositionText','insertFromDrop','historyUndo']){
   const input=new InputEvent('beforeinput',{inputType:type,bubbles:true,cancelable:true});if(e.dispatchEvent(input))throw Error('Allowed mutation: '+type);
  }
  if(document.execCommand('insertText',false,'forbidden'))throw Error('Native insertion succeeded');})()`);
 await click('#search-toggle');
 await js("const q=document.querySelector('#search-query');q.value='needle';q.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#search-replacement').value='changed'");
 assert.equal(await js("document.querySelector('#search-replace-all').disabled"),true);
 await click('[data-search-scope="project"]');
 await click('#search-replace-all');
 await wait(async()=> (await snapshot()).notes.find(note=>note.id==='a').html.includes('changed'),'project replacement');
 assert.equal((await snapshot()).notes.find(note=>note.id==='b').html,guarded.html);
 await wait(()=>js("document.querySelector('#toast').textContent.includes('Matches skipped in read-only notes: 1')"),'skipped match count');
 await click('#search-close');
 await click('#menu-toggle');await click('[data-action="settings"]');
 await wait(()=>js("!document.querySelector('#dialog-backdrop').hidden"),'settings');
 await click('[data-tab="application"]');
 await click('[data-select-trigger="setting-language"]');await click('[data-select-option="setting-language"][data-value="ru"]');
 await click('[data-select-trigger="setting-theme"]');await click('[data-select-option="setting-theme"][data-value="light"]');
 await click('#dialog-confirm');
 await wait(()=>js("document.documentElement.lang==='ru'&&document.body.classList.contains('light')"),'Russian light theme');
 globalShortcut.register=()=>false;
 try{await rejectShortcut(/Не удалось зарегистрировать горячую клавишу: Ctrl\+Alt\+X/);}finally{globalShortcut.register=registerShortcut;}
 await menu('b');
 assert.equal(await js(`document.querySelector(${JSON.stringify(action)}).textContent.trim()`),'Изменение');
 assert.equal(await js(`!!document.querySelector(${JSON.stringify(action)}).querySelector('[aria-checked],input')`),false);
 await shot('32-edit-action-ru-light');
 await click(action);await wait(async()=>await glyph('b')==='#i-note','document icon restored');
 assert.equal(await js("document.querySelector('#editor').isContentEditable"),true);
 await assert.rejects(js("window.nocturneNotes.updateNote({id:'b',title:'Stale',html:'<p>Stale</p>',editGeneration:1})"),/режим редактирования/i);
 await click(row('a'));await wait(()=>js("document.querySelector('.note-row.active').dataset.id==='a'&&document.querySelector('#editor').isContentEditable"),'switch to editable note');
 await js("const e=document.querySelector('#editor');e.innerHTML='<p>Pending edit</p>';e.dispatchEvent(new InputEvent('input',{inputType:'insertText',bubbles:true}))");
 const update=ProjectStoreV3.prototype.updateNotes;
 ProjectStoreV3.prototype.updateNotes=()=>{throw Object.assign(new Error('Synthetic save failure'),{code:'ENOSPC'});};
 try{
  await menu('a');await click(action);
  await wait(()=>js("document.querySelector('#toast').textContent.includes('Нет места')"),'failed save before mode change');
  assert.equal((await snapshot()).notes.find(note=>note.id==='a').readOnly,false);
  assert.equal(await js("document.querySelector('#editor').textContent"),'Pending edit');
 }finally{ProjectStoreV3.prototype.updateNotes=update;}
 await menu('a');await click(action);await wait(async()=>await glyph('a')==='#i-note-lock','save followed by mode change');
 assert.equal((await snapshot()).notes.find(note=>note.id==='a').html,'<p>Pending edit</p>');
 await js("window.nocturneNotes.protectProject('synthetic UI passphrase')");
 window.webContents.forcefullyCrashRenderer();
 await wait(()=>window.isVisible()&&js("document.querySelector('#editor').textContent===''&&!!document.querySelector('#password-current')"),'protected crash recovery');
 assert.equal((await snapshot()).locked,true);
 await js("document.querySelector('#password-current').value='synthetic UI passphrase';document.querySelector('#dialog-confirm').click()");
 await wait(async()=>!(await snapshot()).locked,'unlock after renderer loss');
 assert.equal((await snapshot()).notes.find(note=>note.id==='b').html,guarded.html);
 await js("window.nocturneNotes.updateSettings({lockScreen:true})");
 await click(row('b'));
 await wait(()=>js("document.querySelector('.note-row.active')?.dataset.id==='b'&&document.querySelector('#editor').isContentEditable"),'editable note before Windows lock event');
 await js("const e=document.querySelector('#editor');e.innerHTML='<p>Pending at Windows lock</p>';e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}))");
 powerMonitor.emit('lock-screen');
 await wait(()=>window.isVisible()&&js("!document.querySelector('#locked-project-title').hidden&&!document.querySelector('#panic-lock').disabled"),'automatic lock complete and window restored');
 assert.equal((await snapshot()).locked,true);
 assert.equal(await js("document.querySelector('#editor').textContent"),'');
 await click('#panic-lock');
 await wait(()=>js("Boolean(document.querySelector('#password-current'))"),'open password dialog from locked toolbar');
 await js("document.querySelector('#password-current').value='synthetic UI passphrase';document.querySelector('#dialog-confirm').click()");
 await wait(async()=>!(await snapshot()).locked,'unlock after Windows lock event');
 assert.equal((await snapshot()).notes.find(note=>note.id==='b').html,'<p>Pending at Windows lock</p>');
 console.log('PASS read-only keyboard and popup, EN/RU, both themes, editor and IPC restrictions, replacement skip, protected renderer recovery, and pending edits at Windows lock');
}
run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
