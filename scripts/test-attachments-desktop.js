'use strict';
const {app,BrowserWindow,dialog}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {newProjectV3}=require('../storage-v3');
const attachments=require('../attachments');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-attachments-ui-'));
const project=path.join(profile,'synthetic.ns'),sample=path.join(profile,'Sample.txt');
const shots=path.join(__dirname,'../ui-review');
fs.mkdirSync(shots,{recursive:true});
newProjectV3(project,[
 {id:'a',title:'First',html:'<p>Ёж <strong>на дороге</strong>. <em>Straße</em> 😀</p>'},
 {id:'b',title:'New note',html:'<p>Second note</p>'}
]);
fs.writeFileSync(sample,'original synthetic bytes');
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({lastProject:project,settings:{language:'en',theme:'dark'}}));
app.setPath('userData',profile);
require('../main');

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(check,label){
 for(let i=0;i<100;i++){try{if(await check())return;}catch{}await delay(60);}
 throw Error('Timeout: '+label);
}
async function run(){
 await app.whenReady();
 let win;await wait(()=>{win=BrowserWindow.getAllWindows()[0];return win?.isVisible();},'visible editor');
 const js=code=>win.webContents.executeJavaScript(code);
 const click=sel=>js('document.querySelector('+JSON.stringify(sel)+').click()');
 const shot=async name=>fs.writeFileSync(path.join(shots,name+'.png'),(await win.webContents.capturePage()).toPNG());
 const snapshot=()=>js('window.nocturneNotes.bootstrap().then(b=>b.project)');
 await wait(()=>js("document.querySelector('.note-row.active')?.dataset.id==='a'"),'note selected');
 await wait(()=>js("!document.querySelector('#attachment-overlay').hidden"),'attachment overlay ready');
 win.focus();
 const points=await js(`(()=>{
  const r=document.querySelector('#editor-surface').getBoundingClientRect();
  return {
   center:{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)},
   corner:{x:Math.round(r.right-27),y:Math.round(r.bottom-27)}
  };
 })()`);
 const move=point=>win.webContents.sendInputEvent({type:'mouseMove',...point});
 const toggleHidden=()=>js("document.querySelector('#attachment-toggle').hidden");
 move(points.center);
 await wait(toggleHidden,'attachment button hidden away from the corner');
 const hit=await js(`Boolean(document.elementFromPoint(${points.corner.x},${points.corner.y})?.closest('#editor-surface'))`);
 assert.equal(hit,true,'The attachment corner must be inside the visible editor');
 try{
  let offset=0;
  await wait(async()=>{
   move({...points.corner,x:points.corner.x+(offset++%2)});
   await delay(160);
   return !await toggleHidden();
  },'attachment button revealed by mouse movement');
  move(points.center);
  await wait(toggleHidden,'attachment button hides after moving away');
 }catch(error){await shot('39-attachment-hover-failure');throw error;}
 const titlePoint=await js(`(()=>{
  const title=document.querySelector('#note-title'),r=title.getBoundingClientRect();
  return {x:Math.round(r.left+12),y:Math.round(r.top+8)};
 })()`);
 win.webContents.sendInputEvent({type:'mouseDown',...titlePoint,button:'right',clickCount:1});
 win.webContents.sendInputEvent({type:'mouseUp',...titlePoint,button:'right',clickCount:1});
 await wait(()=>js("!document.querySelector('#editor-context').hidden"),'custom note title context menu');
 assert.deepEqual(await js("[...document.querySelectorAll('#editor-context button')].map(button=>button.textContent)"),
  ['Undo','Redo','Cut','Copy','Paste','Select all']);
 await click('#editor-context button:last-child');
 assert.deepEqual(await js("(()=>{const title=document.querySelector('#note-title');return [title.selectionStart,title.selectionEnd];})()"),[0,5]);
 await js(`(()=>{
  const editor=document.querySelector('#editor');editor.focus();
  const range=document.createRange();range.selectNodeContents(editor.firstElementChild);
  getSelection().removeAllRanges();getSelection().addRange(range);
  editor.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
 })()`);
 await wait(()=>js("!document.querySelector('#editor-context').hidden"),'editor menu');
 const items=await js("[...document.querySelectorAll('#editor-context button')].map(b=>b.textContent)");
 assert.equal(items[items.indexOf('Case')+1],'Checklist');
 await click('#editor-context [aria-haspopup=menu]');
 assert.deepEqual(await js("[...document.querySelectorAll('#editor-case button')].map(b=>b.textContent)"),['Upper','Lower','Sentence','Title','Invert']);
 await shot('40-case-en-dark');
 await click('#editor-case button:first-child');
 assert.equal(await js("document.querySelector('#editor').innerHTML"),'<p>ЁЖ <strong>НА ДОРОГЕ</strong>. <em>STRASSE</em> 😀</p>');
 await click('#edit-undo');
 assert.equal(await js("document.querySelector('#editor').textContent"),'Ёж на дороге. Straße 😀');
 const selectedContext=()=>js(`(()=>{
  const editor=document.querySelector('#editor');editor.focus();
  const range=document.createRange();range.selectNodeContents(editor.querySelector('li')||editor.firstElementChild);
  getSelection().removeAllRanges();getSelection().addRange(range);
  editor.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
 })()`);
 const changeCase=async(label,mode)=>{
  await selectedContext();
  await js(`Array.from(document.querySelectorAll('#editor-context button')).find(b=>b.textContent===${JSON.stringify(label)}).click()`);
  await js(`Array.from(document.querySelectorAll('#editor-case button')).find(b=>b.textContent===${JSON.stringify(mode)}).click()`);
 };
 for(const [mode,expected] of [
  ['Lower','ёж на дороге. straße 😀'],
  ['Title','Ёж На Дороге. Straße 😀'],
  ['Invert','ёЖ НА ДОРОГЕ. sTRASSE 😀']
 ]){
  await changeCase('Case',mode);
  assert.equal(await js("document.querySelector('#editor').textContent"),expected,mode);
  assert.equal(await js("document.querySelector('#editor strong')?.parentElement.tagName"),'P',mode);
  if(mode==='Title'){
   await changeCase('Case','Sentence');
   assert.equal(await js("document.querySelector('#editor').textContent"),'Ёж на дороге. Straße 😀');
   await click('#edit-undo');
   assert.equal(await js("document.querySelector('#editor').textContent"),expected);
  }
  await click('#edit-undo');
  assert.equal(await js("document.querySelector('#editor').textContent"),'Ёж на дороге. Straße 😀',mode);
  if(mode==='Invert'){
   await click('#edit-redo');
   assert.equal(await js("document.querySelector('#editor').textContent"),expected);
   await click('#edit-undo');
  }
 }
 const checklist=()=>js("Array.from(document.querySelectorAll('#editor-context button')).find(b=>b.textContent==='Checklist').click()");
 await selectedContext();await checklist();
 assert.equal(await js("document.querySelector('#editor ul[data-checklist] li')?.textContent"),'Ёж на дороге. Straße 😀');
 const marker=await js(`(()=>{
  const li=document.querySelector('#editor ul[data-checklist] li');
  const first=document.createTreeWalker(li,NodeFilter.SHOW_TEXT).nextNode();
  const range=document.createRange();range.setStart(first,0);range.setEnd(first,1);
  const offset=()=>{
   const circle=getComputedStyle(li,'::before'),text=range.getBoundingClientRect();
   return li.getBoundingClientRect().top+parseFloat(circle.top)-(text.top+text.height/2);
  };
  const empty=offset();
  li.dataset.checked='1';const checked=offset();
  li.dataset.checked='0';
  return {empty,checked};
 })()`);
 assert.ok(Math.abs(marker.empty)<=4,`Checklist marker is ${marker.empty.toFixed(2)} px from the first text line; expected at most 4 px`);
 assert.equal(marker.checked,marker.empty,'Checked and unchecked markers use the same vertical center');
 const checklistCenters=`()=>[...document.querySelectorAll('#editor ul[data-checklist] li')].map(li=>
  li.getBoundingClientRect().top+parseFloat(getComputedStyle(li,'::before').top))`;
 const assertChecklistPitch=(centers,count,phase)=>{
  assert.equal(centers.length,count,phase);
  for(let index=1;index<centers.length;index++){
   const pitch=centers[index]-centers[index-1];
   assert.ok(Math.abs(pitch-25)<=.5,`${phase}: checklist items ${index} and ${index+1} are ${pitch} px apart; expected 25 px`);
  }
 };
 const checklistLength=50;
 for(let count=2;count<=checklistLength;count++){
  const {empty,filled}=await js(`(()=>{
   const editor=document.querySelector('#editor'),last=editor.querySelector('ul[data-checklist] li:last-child');
   const centers=${checklistCenters};
   editor.focus();
   const range=document.createRange();range.selectNodeContents(last);range.collapse(false);
   const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
   editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
   const empty=centers();
   if(!document.execCommand('insertText',false,'Ёж'))throw Error('Could not type in the new checklist item');
   return {empty,filled:centers()};
  })()`);
  assertChecklistPitch(empty,count,`After Enter on item ${count-1}`);
  assertChecklistPitch(filled,count,`After typing in item ${count}`);
  if(count===4)await shot('43-checklist-enter-alignment');
 }
 const offsets=await js(`[...document.querySelectorAll('#editor ul[data-checklist] li')].map(li=>{
  const first=document.createTreeWalker(li,NodeFilter.SHOW_TEXT).nextNode();
  const range=document.createRange();range.setStart(first,0);range.setEnd(first,1);
  const text=range.getBoundingClientRect(),circle=getComputedStyle(li,'::before');
  return li.getBoundingClientRect().top+parseFloat(circle.top)-(text.top+text.height/2);
 })`);
 assert.ok(Math.max(...offsets)-Math.min(...offsets)<=1,'All 50 rows align with the same first glyph as the original row');
 await js("(()=>{const gap=document.createElement('p');gap.append(document.createElement('br'));document.querySelector('#editor').prepend(gap);})()");
 assertChecklistPitch(await js(`(${checklistCenters})()`),checklistLength,'After adding a paragraph before the checklist');
 await js("document.querySelector('#editor > p:first-child').remove()");
 await selectedContext();await checklist();
 assert.equal(await js("document.querySelector('#editor ul')"),null);
 assert.equal(await js("document.querySelector('#editor p strong')?.textContent"),'на дороге');
 await click('.note-row[data-id=b] + .note-more');
 await wait(()=>js("!document.querySelector('#note-menu').hidden"),'note menu from ellipsis');
 assert.equal(await js("document.activeElement.closest('#note-menu')?.id"),'note-menu');
 assert.equal(await js("document.querySelector('[data-note-action=pin-note]').nextElementSibling.dataset.noteAction"),'attachments');
 const naturalList=attachments.list;
 try{
  const threshold=Math.ceil(attachments.MAX_PROJECT_BYTES*4/5);
  attachments.list=(db,id)=>({...naturalList(db,id),used:threshold});
  await click('[data-note-action=attachments]');
  await wait(()=>js("document.querySelector('#attachment-panel').textContent.includes('No attachments')"),'second note empty panel');
  assert.match(await js("document.querySelector('.attachment-warning').textContent"),/80%/);
  await click('#attachment-panel button[aria-label=Close]');
  attachments.list=(db,id)=>({...naturalList(db,id),used:threshold-1});
  await click('.note-row[data-id=b] + .note-more');
  await click('[data-note-action=attachments]');
  await wait(()=>js("document.querySelector('#attachment-panel').textContent.includes('No attachments')"),'panel after simulated quota release');
  assert.equal(await js("document.querySelector('.attachment-warning')"),null);
 }finally{attachments.list=naturalList;}
 const picker=dialog.showOpenDialog;
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[sample,path.join(profile,'Unavailable.txt')]});
 try{
  await click('#attachment-panel .attachment-head button[aria-label="Attach files"]');
  await wait(()=>js("Boolean(document.querySelector('.attachment-result .attachment-results'))"),'mixed attachment result');
  assert.deepEqual(await js("[...document.querySelectorAll('.attachment-result-row strong')].map(row=>row.textContent)"),['Sample.txt','Unavailable.txt']);
  assert.equal(await js("document.querySelector('.attachment-result-row span').textContent"),'Added');
  await click('#dialog-confirm');
  await wait(()=>js("document.querySelector('#attachment-panel .attachment-filename')?.textContent==='Sample.txt'"),'attachment listed');
 }finally{dialog.showOpenDialog=picker;}
 assert.equal((await snapshot()).activeId,'b');
 assert.equal(await js("Boolean(document.querySelector('.note-row[data-id=b] .note-attachment'))"),true);
 assert.equal(await js("Boolean(document.querySelector('.note-row[data-id=a] .note-attachment'))"),false);
 assert.equal(await js("document.querySelectorAll('#attachment-panel button[aria-label=\"Attach files\"]').length"),1);
 assert.match(await js("document.querySelector('#attachment-panel').textContent"),/Attachment storage.*Gb/);
 await shot('41-attachments-en-dark');
 await click('#attachment-panel .attachment-tool[aria-label=Close]');
 await click('#menu-toggle');
 const order=await js("[...document.querySelectorAll('#app-menu button')].map(b=>b.dataset.action)");
 assert.equal(order[order.indexOf('save-as')+1],'optimize');
 assert.equal(await js("document.querySelector('[data-action=optimize] span').textContent"),'Optimize');
 await click('[data-action=optimize]');
 await wait(()=>js("document.querySelector('#toast').textContent.includes('Project optimized')"),'optimization and save');
 assert.equal((await snapshot()).notes.find(n=>n.id==='b').attachmentCount,1);
 await click('#add-note');
 await wait(()=>js("document.querySelector('.note-row.active .note-row-label')?.textContent==='New note'"),'English default note name');
 const automatic=(await snapshot()).activeId;
 assert.equal((await snapshot()).notes.find(n=>n.id===automatic).title,'');
 await js("const e=document.querySelector('#editor');e.innerHTML='<p>Body only</p>';e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));");
 await click('#save-shortcut');
 await wait(async()=> (await snapshot()).notes.find(n=>n.id===automatic).html==='<p>Body only</p>','automatic title body saved');
 await click('#menu-toggle');await click('[data-action=settings]');
 await wait(()=>js("Boolean(document.querySelector('#setting-attachments'))"),'attachment preference');
 await click('#setting-attachments');await click('[data-tab=application]');
 await click('[data-select-trigger=setting-language]');await click('[data-select-option=setting-language][data-value=ru]');
 await click('[data-select-trigger=setting-theme]');await click('[data-select-option=setting-theme][data-value=light]');
 await click('#dialog-confirm');
 await wait(()=>js("document.documentElement.lang==='ru'&&document.body.classList.contains('light')"),'Russian light theme');
 assert.equal(await js("document.querySelector('.note-row.active .note-row-label').textContent"),'Новая заметка');
 assert.equal(await js("document.querySelector('.note-row[data-id=b] .note-row-label').textContent"),'New note');
 await changeCase('Регистр','Верхний');
 assert.equal(await js("document.querySelector('#editor').textContent"),'BODY ONLY');
 await click('#save-shortcut');
 await wait(async()=> (await snapshot()).notes.find(n=>n.id===automatic).html==='<p>BODY ONLY</p>','case edit saved');
 await click('.note-row[data-id=b] + .note-more');await click('[data-note-action=attachments]');
 await wait(()=>js("document.querySelector('#attachment-panel').textContent.includes('Вложения')"),'settings preserve context entry');
 assert.equal(await js("document.querySelector('#attachment-toggle').hidden"),true);
 await shot('42-attachments-ru-light');
 console.log('PASS note menu, Unicode Case and undo, attachment picker, note indicator, setting, and Optimize in Electron');
}
run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
