'use strict';
const {app,BrowserWindow,shell,globalShortcut,screen}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v3-ui-'));app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({bounds:{x:-9000,y:-9000,width:900,height:650}}));
const main=require('../main');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn,label='condition'){let lastError='';for(let i=0;i<150;i++){try{const result=await fn();if(result)return result;}catch(e){lastError=String(e?.message||e);}await delay(100);}throw Error('V3 '+label+' timeout'+(lastError?' (last error: '+lastError+')':''));}
(async()=>{
 await app.whenReady();const win=await wait(()=>BrowserWindow.getAllWindows()[0]);const js=async s=>{try{return await win.webContents.executeJavaScript(s);}catch(e){throw Error(`Renderer script failed: ${s.slice(0,100)}`,{cause:e});}};
 await wait(()=>win.isVisible()&&js("!!document.querySelector('.note-row') && !!document.querySelector('#v3-tools-toggle')"),'renderer bootstrap');
 const startupBounds=win.getBounds(),display=screen.getPrimaryDisplay().workArea;
 assert.ok(startupBounds.x>=display.x&&startupBounds.x<display.x+display.width);
 assert.ok(startupBounds.y>=display.y&&startupBounds.y<display.y+display.height,'Saved coordinates outside the desktop must fall back to the primary display');
 const data=await js("window.nocturneNotes.bootstrap()");assert.equal(data.project.formatVersion,3);
 const next=await js(`(async()=>{const a=window.nocturneNotes;const p=await a.createFolder('Smoke folder');const id=p.folders.find(f=>f.name==='Smoke folder').id;const pinned=await a.createNote();await a.updateNote({id:pinned.id,title:'Pinned smoke',html:'<p>Pinned</p>'});await a.setNotePinned(pinned.id,true);const root=await a.createNote();await a.updateNote({id:root.id,title:'Root smoke',html:'<p>Root</p>'});const n=await a.createNote(id);const q=await a.createTag('Smoke tag');const tag=q.tags.find(t=>t.name==='Smoke tag').id;await a.setNoteTags(n.id,[tag]);await a.updateNote({id:n.id,title:'Smoke note',html:'<p>Text</p><table><tbody><tr><td>Cell</td></tr></tbody></table><ul data-checklist="1"><li data-checked="1">Done</li></ul>'});return (await a.bootstrap()).project;})()`);
 const note=next.notes.find(n=>n.title==='Smoke note');assert.ok(note&&note.folderId&&note.tags.length===1);assert.match(note.html,/<table>/);assert.match(note.html,/data-checklist/);
 // Reload to synchronize actual renderer state with committed fixtures.
 win.webContents.reload();await wait(()=>!win.webContents.isLoading()&&js("!!document.querySelector('#editor td')"));
 const folderVisual=await js("(()=>{const f=document.querySelector('.v3-folder'),n=f?.nextElementSibling?.querySelector('.note-row');return {folder:!!f,icon:!!f?.querySelector('.folder-icon'),hasCount:!!f?.querySelector('.folder-count'),noteIcon:!!n?.querySelector('.note-document-icon')};})()");
 assert.ok(folderVisual.folder&&folderVisual.icon&&folderVisual.noteIcon,'Folder heading or nested note icon missing');
 assert.equal(folderVisual.hasCount,false,'Folder note counts must be off by default');
 const checkmarkLeft=await js("(()=>{const li=document.querySelector('#editor ul[data-checklist=\\\"1\\\"]>li');if(!li)return null;li.dataset.checked='1';return getComputedStyle(li,'::after').left;})()");assert.equal(checkmarkLeft,'7px','Checklist tick optical offset');
 const table=await js(`(()=>{const editor=document.querySelector('#editor'),cell=editor.querySelector('td');editor.focus();const range=document.createRange();range.selectNodeContents(cell);range.collapse(true);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);cell.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));const node=selection.anchorNode,el=node?.nodeType===1?node:node?.parentElement;return {rows:editor.querySelectorAll('tr').length,outside:!!el&&!el.closest('td')};})()`);
 assert.equal(table.rows,1,'Tab must not create a row');assert.equal(table.outside,true,'Tab must leave last cell');
 const shotDir=path.join(process.cwd(),'ui-review');fs.mkdirSync(shotDir,{recursive:true});
 const shot=async(name,w=win)=>{await delay(180);fs.writeFileSync(path.join(shotDir,name+'.png'),(await w.webContents.capturePage()).toPNG());};
 const darkWindow=await js("(()=>{const s=getComputedStyle(document.querySelector('.window'));return {clip:s.backgroundClip,shadow:s.boxShadow,radius:s.borderTopLeftRadius};})()");
 assert.deepEqual(darkWindow,{clip:'padding-box',shadow:'none',radius:'29px'});
 const selectionMark=await js("getComputedStyle(document.querySelector('.note-row.active'),'::before').width");
 assert.equal(selectionMark,'2px','The active note needs a narrow left accent');
 await shot('21-window-edge-dark');
 const click=selector=>js('document.querySelector('+JSON.stringify(selector)+').click()');
 const openTool=async name=>{await click('#v3-tools-toggle');await wait(()=>js("!document.querySelector('#v3-tools-menu').hidden"),'tools menu');await click(`[data-v3-tool="${name}"]`);};
 const dialogOpen=()=>js("!document.querySelector('#dialog-backdrop').hidden");
 const dialogClosed=()=>js("document.querySelector('#dialog-backdrop').hidden");
 const settingsOpen=async()=>{await click('#menu-toggle');await click('[data-action="settings"]');await wait(()=>js("!!document.querySelector('.v3-tabs')&&!document.querySelector('#dialog-backdrop').hidden"));};
 win.focus();win.webContents.focus();
 const fixtureHtml=await js("document.querySelector('#editor').innerHTML");
 const editorLines=await js(`(()=>{
  const editor=document.querySelector('#editor'),root=document.documentElement;
  const initialSize=root.style.getPropertyValue('--font-size'),initialHtml=editor.innerHTML;
  const measure=html=>{
   editor.innerHTML=html;
   const walker=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT),tops=[];
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    const range=document.createRange();range.selectNodeContents(node);tops.push(range.getBoundingClientRect().top);
   }
   return tops.slice(1).map((top,i)=>top-tops[i]);
  };
  const results=[];
  for(const size of [10,17,20,26,35]){
   root.style.setProperty('--font-size',size+'px');
   const inline=measure('<p>Привет<br>Разное<br>Другое</p>');
   const block=measure('<p>Привет</p><div>Разное</div><p>Другое</p>');
   results.push({size,inline,block});
  }
  root.style.setProperty('--font-size',initialSize);editor.innerHTML=initialHtml;
  return results;
 })()`);
 for(const {size,inline,block} of editorLines)assert.ok(block.every((value,i)=>Math.abs(value-inline[i])<=1),JSON.stringify({size,inline,block}));
 const copyPaste=await js(`(()=>{
  const editor=document.querySelector('#editor');editor.focus();
  editor.innerHTML='<p>First</p><p><br></p><p><strong>Second</strong></p><p>Third<br>Fourth</p>';
  const range=document.createRange();range.selectNodeContents(editor);
  const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
  const clipboardData=new DataTransfer();
  editor.dispatchEvent(new ClipboardEvent('copy',{clipboardData,bubbles:true,cancelable:true}));
  const result={text:clipboardData.getData('text/plain'),html:clipboardData.getData('text/html')};
  editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  result.inserted=[...editor.querySelectorAll('br')].length;
  return result;
 })()`);
 assert.equal(copyPaste.text,'First\n\nSecond\nThird\nFourth');
 assert.match(copyPaste.html,/<strong>Second<\/strong>/);
 assert.equal(copyPaste.inserted,4,'Paste should preserve the intentional empty line and avoid additional paragraph breaks');
 const mixedCopies=await js(`(()=>{
  const e=document.querySelector('#editor'),s=getSelection(),copies=[];
  const fixtures=['<p>First</p><div><br></div><p>Third</p>','<div>First<br></div>Second<br>Third'];
  for(const html of fixtures){
   e.innerHTML=html;
   const rounds=[];copies.push(rounds);
   for(let i=0;i<4;i++){
    const r=document.createRange();r.selectNodeContents(e);s.removeAllRanges();s.addRange(r);
    const data=new DataTransfer();
    e.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));
    rounds.push(data.getData('text/plain'));
    e.innerHTML='<p><br></p>';s.collapse(e.firstChild,0);
    e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
   }
  }
  return copies;
 })()`);
 assert.deepEqual(mixedCopies,[Array(4).fill('First\n\nThird'),Array(4).fill('First\nSecond\nThird')]);
 await js(`(()=>{
  const editor=document.querySelector('#editor');
  editor.innerHTML='<p style="line-height:1">Привет<br>Разное<br>Другое</p>';editor.focus();
  const range=document.createRange();range.selectNodeContents(editor.firstElementChild);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
 })()`);
 await wait(()=>js("!document.querySelector('#editor-selection-paint').hidden"),'tight multiline selection paint');
 assert.equal(await js("window.getSelection().toString()"),'Привет\nРазное\nДругое');
 assert.equal(await js("getComputedStyle(document.querySelector('#editor p')).lineHeight"),'17px','Selection must preserve line spacing');
 await shot('20-tight-selection-dark');
 await js("(()=>{const p=document.querySelector('#editor p'),n=p.firstChild;getSelection().setBaseAndExtent(n,0,n,n.length);})()");
 await wait(()=>js(`(()=>{
  const c=document.querySelector('#editor-selection-paint'),b=c.getBoundingClientRect(),r=getSelection().getRangeAt(0).getBoundingClientRect();
  if(c.hidden)return false;
  const scale=c.height/b.height,x=Math.round((r.left+r.width/2-b.left)*scale);
  const pixels=c.getContext('2d').getImageData(x,0,1,c.height).data;
  let height=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i])height++;
  return height>0&&height/scale<r.height;
 })()`),'single-line selection uses a compact band');
 await js("window.getSelection().removeAllRanges();document.querySelector('#editor').innerHTML="+JSON.stringify(fixtureHtml));
 // Native Select All must keep the full range while painting visible lines only.
 await js("(()=>{const e=document.querySelector('#editor');e.innerHTML='<p style=\"line-height:1\">Пример плотной строки</p>'.repeat(660);e.focus();getSelection().collapse(e.firstElementChild.firstChild,0);})()");
 await wait(()=>js("document.hasFocus()&&document.activeElement.id==='editor'"),'editor focused before native selection');
 win.webContents.selectAll();
 await wait(async()=>{const {count,...context}=await js("(()=>{const s=getSelection(),e=document.querySelector('#editor');return {count:(s.toString().match(/Пример/g)||[]).length,lines:e.children.length,focus:document.activeElement.id,inside:e.contains(s.anchorNode)&&e.contains(s.focusNode),collapsed:s.isCollapsed};})()");assert.equal(count,660,JSON.stringify({count,...context}));return true;},'full native selection');
 await wait(()=>js("document.querySelector('#editor').classList.contains('selection-painted')"),'visible painting for a long native selection');
 await js("document.querySelector('#editor-scroll').scrollTop=1500");
 await wait(()=>js("document.querySelector('#editor-scroll').scrollTop===1500&&document.querySelector('#editor').classList.contains('selection-painted')&&(getSelection().toString().match(/Пример/g)||[]).length===660"),'selection redraw retains the full range after scrolling');
 await js("document.querySelector('#editor-scroll').scrollTop=0");
 await js("window.getSelection().removeAllRanges();document.querySelector('#editor').innerHTML="+JSON.stringify(fixtureHtml));
 await js("(()=>{const e=document.querySelector('#editor');e.innerHTML='<p><strong><span style=\"color:#597bb0;background-color:#e6b5c3\">ABCD</span></strong></p>';e.focus();const n=e.querySelector('span').firstChild;getSelection().setBaseAndExtent(n,1,n,3);})()");
 await wait(()=>js("!document.querySelector('#floating-toolbar').hidden"),'color toolbar');
 await click('#color-button');
 assert.equal(await js("document.querySelector('#color-popover [data-color=\"#597bb0\"]').getAttribute('aria-pressed')"),'true');
 assert.equal(await js("[...document.querySelectorAll('#color-popover [data-theme-color]')].map(b=>b.dataset.color).join()"),'#c5c5c9');
 assert.equal(await js("document.querySelector('#color-grid').children.length"),35);
 await click('#color-popover [data-theme-color]');
 const textStyles=()=>js("(()=>{const e=document.querySelector('#editor'),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),out=[];for(let n=walker.nextNode();n;n=walker.nextNode()){if(!n.length)continue;const s=n.parentElement.closest('span');out.push([n.data,s?.style.color||'',s?.style.backgroundColor||'',!!n.parentElement.closest('strong')]);}return out;})()");
 const coloring=await textStyles();
 assert.deepEqual(coloring,[['A','rgb(89, 123, 176)','rgb(230, 181, 195)',true],['BC','','rgb(230, 181, 195)',true],['D','rgb(89, 123, 176)','rgb(230, 181, 195)',true]]);
 await click('#v3-marker-button');
 assert.ok(await js("[...document.querySelectorAll('#v3-marker button')].some(b=>b.style.backgroundColor==='rgb(134, 168, 235)')"));
 assert.ok(await js("[...document.querySelectorAll('#v3-marker button[aria-pressed=true]')].some(b=>b.style.backgroundColor==='rgb(230, 181, 195)')"));
 await click('#v3-marker .v3-marker-none');
 assert.deepEqual(await textStyles(),[['A','rgb(89, 123, 176)','rgb(230, 181, 195)',true],['BC','','',true],['D','rgb(89, 123, 176)','rgb(230, 181, 195)',true]]);
 await js("(()=>{const e=document.querySelector('#editor'),nodes=e.querySelectorAll('strong span');getSelection().setBaseAndExtent(nodes[0].firstChild,0,nodes[2].firstChild,1);})()");
 await click('#v3-marker-button');
 assert.equal(await js("document.querySelectorAll('#v3-marker [aria-pressed=true]').length"),0);
 await click('#v3-marker .v3-marker-none');
 assert.deepEqual(await textStyles(),[['A','rgb(89, 123, 176)','',true],['BC','','',true],['D','rgb(89, 123, 176)','',true]]);
 await js("window.getSelection().removeAllRanges();document.querySelector('#editor').innerHTML="+JSON.stringify(fixtureHtml));
 await wait(()=>js("document.querySelector('#editor-selection-paint').hidden"),'selection paint clears');
 // Exercise the table toolbar button with a non-table text selection.
 await js("(()=>{const editor=document.querySelector('#editor'),item=editor.querySelector('li');if(!item)throw Error('Checklist item missing');const range=document.createRange();range.selectNodeContents(item);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);item.scrollIntoView({block:'nearest'});editor.focus();return true;})()");
 await wait(()=>js("!document.querySelector('#floating-toolbar').hidden && document.querySelector('#v3-table-toolbar').getBoundingClientRect().width>0"),'table toolbar');
 assert.match(await js("getComputedStyle(document.querySelector('#floating-toolbar')).backdropFilter"),/blur\(17px\)/);
 await click('#v3-table-toolbar');await wait(()=>js("!!document.querySelector('.v3-table-grid')&&!document.querySelector('#dialog-backdrop').hidden"),'table picker');await shot('01-table-picker-dark');
 assert.equal(await js("Math.round(document.querySelector('.glass-dialog').getBoundingClientRect().width)"),366,'Table picker should use its narrower dialog');
 assert.ok(await js("document.querySelector('.glass-dialog .v3-setting input[type=number]').getBoundingClientRect().width>=165"),'Numeric fields should use the available width');
 await click('.v3-table-grid button:nth-child(12)');
 await wait(()=>js("document.querySelectorAll('#editor table').length===2"));
 await shot('02-table-created-dark');
 // Use the exact native-context-menu IPC route, then select the table node (including empty cells).
 const coords=await js("(()=>{const c=[...document.querySelectorAll('#editor table')].find(t=>t.querySelectorAll('td').length>1).querySelector('td'),r=c.getBoundingClientRect();return {x:Math.round(r.left+5),y:Math.round(r.top+5)};})()");
 win.webContents.send('app:editor-structure',{action:'manage-or-insert',...coords});
 await wait(()=>js("!document.querySelector('#v3-menu').hidden&&document.querySelectorAll('#v3-menu .v3-table-command-group').length===2"),'shared table controls');
 await shot('16-table-controls-dark');
 const actionGeometry=await js("(()=>{const a=[...document.querySelectorAll('#v3-menu .v3-table-actions>button')],r=a.map(b=>b.getBoundingClientRect());return {labels:a.map(b=>b.textContent.trim()),left:r[0]?.left,right:r[1]?.left,gap:r[1]?.left-r[0]?.right,overlap:r[0]?.right>r[1]?.left};})()");
 const uiLanguage=await js('document.documentElement.lang');assert.deepEqual(actionGeometry.labels,uiLanguage==='ru'?['Выделить','Удалить']:['Select','Delete']);assert.ok(actionGeometry.left<actionGeometry.right&&actionGeometry.gap>=6&&!actionGeometry.overlap,'Table actions overlap or are reversed: '+JSON.stringify(actionGeometry));
 assert.ok(await js("document.querySelector('#v3-menu').scrollHeight-document.querySelector('#v3-menu').clientHeight")<=1,'Table controls should fit without a scrollbar');
 await click('#v3-menu .v3-table-actions button:first-child');
 assert.equal(await js("(()=>{const r=getSelection().getRangeAt(0);return r.startContainer===r.endContainer&&r.endOffset===r.startOffset+1&&r.startContainer.childNodes[r.startOffset]?.tagName==='TABLE';})()"),true);
 await js("document.querySelector('#editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}))");
 await wait(dialogOpen,'explicit table selection Delete');await click('#dialog-confirm');await wait(()=>js("document.querySelectorAll('#editor table').length===1"),'selected table removal');
 await js("(()=>{const editor=document.querySelector('#editor'),table=editor.querySelector('table'),cells=[...table.querySelectorAll('td')],range=document.createRange(),selection=window.getSelection(),first=cells[0].firstChild,last=cells[cells.length-1].lastChild;range.setStart(first,0);range.setEnd(last,last.length);selection.removeAllRanges();selection.addRange(range);editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));return true;})()");
 await wait(dialogOpen,'Delete-key table confirmation');await click('#dialog-confirm');await wait(()=>js("document.querySelectorAll('#editor table').length===0"),'Delete-key table removal');
 // Keep the tag editor open after a batch and show selected chips.
 await openTool('tags');await wait(()=>js("!!document.querySelector('.v3-tag-input input')&&!document.querySelector('#dialog-backdrop').hidden"));
 await js("document.querySelector('.v3-tag-input input').value='Alpha,Beta';document.querySelector('.v3-tag-input button').click()");
 await wait(()=>js("document.querySelector('.v3-inline-status')?.textContent.length>0&&[...document.querySelectorAll('.v3-chip')].some(x=>x.textContent.includes('Beta'))"));
 assert.ok(await dialogOpen());
 const chipGeometry=await js("(()=>{const c=document.querySelector('.v3-chip'),t=c?.querySelector('button:first-child'),x=c?.querySelector('.v3-chip-remove'),s=x?.querySelector('svg'),cr=c?.getBoundingClientRect(),tr=t?.getBoundingClientRect(),xr=x?.getBoundingClientRect(),sr=s?.getBoundingClientRect();return {textY:Math.abs((tr?.top+tr?.bottom)/2-(cr?.top+cr?.bottom)/2),crossX:Math.abs((xr?.left+xr?.right)/2-(sr?.left+sr?.right)/2),crossY:Math.abs((xr?.top+xr?.bottom)/2-(sr?.top+sr?.bottom)/2)};})()");
 assert.ok(chipGeometry.textY<=1&&chipGeometry.crossX<=.5&&chipGeometry.crossY<=.5,'Tag chip alignment: '+JSON.stringify(chipGeometry));
 const chipCenters=await js("(()=>{const b=document.querySelector('.v3-chip-remove'),p=b.getBoundingClientRect(),s=b.querySelector('svg').getBoundingClientRect();return Math.abs(p.left+p.width/2-s.left-s.width/2);})()");
 assert.ok(chipCenters<=.25,'The remove glyph should be centered independently of the divider '+chipCenters);
 await shot('03-tag-chips-dark');await click('#dialog-confirm');await wait(dialogClosed);await delay(250);
 // Settings geometry, real custom dropdown, live theme preview and persistence.
 await js("document.dispatchEvent(new KeyboardEvent('keydown',{code:'Comma',ctrlKey:true,bubbles:true,cancelable:true}))");
 await wait(()=>js("!!document.querySelector('.v3-tabs')&&!document.querySelector('#dialog-backdrop').hidden"),'Ctrl+, opens settings');
 const editorSettingOrder=await js("Array.from(document.querySelectorAll('[data-v3-tab=editor] .setting-row'),row=>row.querySelector('input')?.id)");
 assert.deepEqual(editorSettingOrder.slice(-2),['setting-show-title','setting-attachments'],'The attachment button option must follow the note title option and be last in Editor settings');
 const nav=await js("document.querySelector('.v3-tabs').getBoundingClientRect().top");
 const headingBottom=await js("document.querySelector('#dialog-heading').getBoundingClientRect().bottom");
 assert.ok(nav-headingBottom>=6,'Settings tabs leave space for the focus outline below the heading');
 await shot('04-settings-editor-dark');await click('[data-tab="saving"]');
 const savingOrder=await js("(()=>{const a=document.querySelector('#setting-autosave').closest('.setting-row'),r=document.querySelector('#setting-restore').closest('.setting-row');return {adjacent:a.nextElementSibling===r};})()");assert.equal(savingOrder.adjacent,true,'Autosave must be directly above Restore last project');
 const sliderGap=(id,dividerAfter)=>js(`(()=>{
  const row=document.getElementById(${JSON.stringify(id)}).closest('.setting-row');
  const control=row.querySelector('.font-controls').getBoundingClientRect();
  const divider=row[${JSON.stringify(dividerAfter?'nextElementSibling':'previousElementSibling')}];
  if(!divider?.classList.contains('v3-section-divider'))throw Error('Expected the slider section divider');
  const line=divider.getBoundingClientRect();
  return ${dividerAfter?'line.top-control.bottom':'control.top-line.bottom'};
 })()`);
 const autosaveGap=await sliderGap('setting-autosave',false);
 await shot('05-settings-saving-dark');
 assert.ok(Math.abs((await js("document.querySelector('.v3-tabs').getBoundingClientRect().top"))-nav)<2,'Settings tabs must not jump');
 await click('[data-tab="security"]');
 assert.equal(await js("document.querySelector('#setting-lock-screen').closest('.setting-row').nextElementSibling===document.querySelector('#setting-idle-minutes').closest('.setting-row')"),true,'Win+L must be above the idle-time slider');
 const securityGap=await sliderGap('setting-idle-minutes',true);
 assert.ok(Math.abs(autosaveGap-securityGap)<=1,`Divider gaps should match (Autosave ${autosaveGap}px, Security ${securityGap}px)`);
 await shot('06-settings-security-dark');
 await click('[data-tab="application"]');await click('label[for="setting-folder-counts"]');
 await click('[data-select-trigger="setting-theme"]');await shot('07-theme-dropdown-dark');
 await js("document.querySelector('[data-select-trigger=setting-theme]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
 assert.equal(await dialogOpen(),true,'Escape must close the open select before closing settings');
 assert.equal(await js("document.querySelector('[data-select-trigger=setting-theme]').getAttribute('aria-expanded')"),'false');
 await click('[data-select-trigger="setting-theme"]');
 await click('[data-select-option="setting-theme"][data-value="light"]');await wait(()=>js("document.body.classList.contains('light')"));
 await shot('08-settings-application-light');await click('[data-tab="editor"]');await shot('09-settings-editor-light');
 await click('#dialog-confirm');await wait(dialogClosed);await delay(300);
 assert.equal((await js("window.nocturneNotes.bootstrap()")).settings.theme,'light');
 assert.equal((await js("window.nocturneNotes.bootstrap()")).settings.showFolderCounts,true);
 await wait(()=>js("!document.querySelector('#toast').hidden"),'settings confirmation toast');
 const toastGeometry=await js("(()=>{const t=document.querySelector('#toast'),r=t.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(t);const q=range.getBoundingClientRect();return {delta:Math.abs((r.top+r.bottom)/2-(q.top+q.bottom)/2),visible:!t.hidden};})()");assert.ok(toastGeometry.visible&&toastGeometry.delta<=2,'Toast text is not vertically centered: '+JSON.stringify(toastGeometry));
 const settingsToast=()=>js("(()=>{const t=document.querySelector('#toast'),r=t.getBoundingClientRect();return {visible:!t.hidden,x:r.left,y:r.top,text:t.textContent,count:document.querySelectorAll('.toast:not([hidden])').length};})()");
 const afterSaved=await settingsToast();
 assert.ok(afterSaved.visible&&afterSaved.count===1&&afterSaved.text==='Settings saved');
 await settingsOpen();
 assert.deepEqual(await settingsToast(),afterSaved,'Reopening settings must not move or duplicate the confirmation');
 await click('#dialog-cancel');await wait(dialogClosed);
 await js(`(()=>{
  const e=document.querySelector('#editor'),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
  e.focus();
  for(let n=walker.nextNode();n;n=walker.nextNode())if(n.data.trim()){
   getSelection().setBaseAndExtent(n,0,n,n.length);
   e.dispatchEvent(new KeyboardEvent('keyup',{key:'Shift',bubbles:true}));
   return;
  }
  throw Error('The palette fixture has no editable text');
 })()`);
 await wait(()=>js("!document.querySelector('#floating-toolbar').hidden"),'light text palette toolbar');
 await click('#color-button');
 assert.equal(await js("[...document.querySelectorAll('#color-popover [data-theme-color]')].map(b=>b.dataset.color).join()"),'#343439');
 await shot('26-palette-light');
 await click('#color-button');
 await js('getSelection().removeAllRanges()');
 await delay(160);
 await shot('22-window-edge-light');
 await shot('23-sidebar-light-and-menu-logo');
 assert.equal(await js("document.querySelector('.v3-folder .folder-count')?.textContent"),'1','Folder count did not appear after saving settings');
 const rowAlignment=await js(`(()=>{
  const count=document.querySelector('.v3-folder .folder-count'),folder=count.closest('.v3-folder');
  const note=document.querySelector('.note-row.active'),label=note.querySelector('.note-row-label');
  const center=(el,axis)=>{const r=el.getBoundingClientRect();return axis==='x'?(r.left+r.right)/2:(r.top+r.bottom)/2;};
  return {height:Math.abs(note.getBoundingClientRect().height-folder.getBoundingClientRect().height),
   noteCenter:Math.abs(center(note,'y')-center(label,'y')),noteBorder:getComputedStyle(note).borderTopWidth,folderBorder:getComputedStyle(folder).borderTopWidth,
   y:['.folder-icon','.folder-name'].map(s=>Math.abs(center(count,'y')-center(folder.querySelector(s),'y')))};
 })()`);
 assert.ok(rowAlignment.height<=1&&rowAlignment.noteCenter<=1&&rowAlignment.y.every(n=>n<=1),JSON.stringify(rowAlignment));
 assert.equal(rowAlignment.noteBorder,'0px');assert.equal(rowAlignment.folderBorder,'1px');
 // Test the real minimum window size, all four panes, and footer separation.
 const priorBounds=win.getBounds();win.setSize(740,480);await wait(()=>js('window.innerHeight<=600'),'minimum window resize');await delay(300);
 const insets=await js("(()=>{const s=getComputedStyle(document.querySelector('#editor-scroll'));return [s.paddingTop,s.paddingRight,s.paddingBottom,s.paddingLeft,s.scrollPaddingTop,s.scrollPaddingRight,s.scrollPaddingBottom,s.scrollPaddingLeft];})()");
 assert.deepEqual(insets,['19px','20px','20px','18px','19px','20px','20px','18px'],'Optical writing and scroll insets must match at the minimum window width');
 await settingsOpen();
 assert.equal(await js("Math.round(document.querySelector('.settings-open .glass-dialog').getBoundingClientRect().width)"),650);
 for(const tab of ['editor','saving','security','application']){
  await click('[data-tab="'+tab+'"]');await delay(120);
  const geometry=await js(`(()=>{const pane=document.querySelector('[data-v3-tab]:not([hidden])'),footer=document.querySelector('.glass-dialog .dialog-buttons').getBoundingClientRect(),rows=[...pane.querySelectorAll('.setting-row,.v3-password-actions')].map(e=>e.getBoundingClientRect());return {bottom:Math.max(...rows.map(r=>r.bottom)),footer:footer.top,scroll:pane.scrollHeight-pane.clientHeight};})()`);
  assert.ok(geometry.bottom<=geometry.footer+1,'Settings overlap footer at minimum size: '+tab+' '+JSON.stringify(geometry));
  assert.ok(geometry.scroll<=1,'Settings pane scrolls at minimum size: '+tab+' '+JSON.stringify(geometry));
 }
 await shot('15-settings-minimum-light');await click('#dialog-cancel');await wait(dialogClosed);win.setBounds(priorBounds);await delay(350);
 // Geometry is measured at actual sidebar widths, not just a default screenshot.
 const originalSidebar=await js("document.querySelector('.window').style.getPropertyValue('--sidebar-w')");
 const counterBox=()=>js("(()=>{const e=document.querySelector('#v3-count'),b=e.getBoundingClientRect(),s=document.querySelector('#editor-scroll').getBoundingClientRect(),r=document.createRange();r.selectNodeContents(e);return {x:s.right-b.left,textX:s.right-r.getBoundingClientRect().left,y:b.top-s.top,text:e.textContent,children:e.children.length,fits:e.scrollWidth<=e.clientWidth};})()");
 const writingInset=()=>js("(()=>{const s=document.querySelector('#editor-scroll').getBoundingClientRect(),t=document.querySelector('#note-title'),b=(t.hidden?document.querySelector('#editor'):t).getBoundingClientRect();return {left:b.left-s.left,right:s.right-b.right,top:b.top-s.top};})()");
 await settingsOpen();await click('#setting-count');await click('#dialog-confirm');await wait(dialogClosed);
 await wait(()=>js("!document.querySelector('#v3-count').hidden"),'word count with heading');
 const withHeading=await counterBox();
 assert.match(withHeading.text,/Words: .* · Chars: /);
 const selectEditorLanguage=async language=>{
  await settingsOpen();await click('[data-tab="application"]');await click('[data-select-trigger="setting-language"]');
  await click('[data-select-option="setting-language"][data-value="'+language+'"]');await click('#dialog-confirm');await wait(dialogClosed);
  await wait(()=>js("document.querySelector('#v3-count').textContent.startsWith("+JSON.stringify(language==='ru'?'Слова: ':'Words: ')+")"),'count label in '+language);
 };
 await selectEditorLanguage('ru');
 const ruCounter=await counterBox();
 assert.equal(ruCounter.x,136,'The shared counter anchor includes the owner-approved 2px left adjustment');
 for(const count of [ruCounter,withHeading])assert.ok(count.children===0&&count.y===4&&count.fits,'The counter must be a single compact line');
 assert.equal(withHeading.x,ruCounter.x,'The English counter must use the Russian anchor');
 assert.equal(withHeading.textX,ruCounter.textX,'Words and Слова must start on the same vertical line');
 await shot('30-counter-russian-light');
 const countFixture=await js("document.querySelector('#editor').innerHTML");
 const setCountFixture=async(html,label)=>{
  await js(`(()=>{const e=document.querySelector('#editor');e.innerHTML=${JSON.stringify(html)};e.dispatchEvent(new InputEvent('input',{inputType:'insertText',bubbles:true}));})()`);
  await wait(()=>js("document.querySelector('#v3-count').textContent==="+JSON.stringify(label)),'recount after a text edit');
 };
 await setCountFixture('<p>'+Array(12).fill('a'.repeat(94)).join(' ')+'</p>','Слова: 12 · Знаки: 1128');
 const longRussian=await counterBox();
 await selectEditorLanguage('en');
 const longEnglish=await counterBox();
 assert.equal(longEnglish.text,'Words: 12 · Chars: 1128');
 assert.equal(longRussian.x,ruCounter.x,'More digits move the Russian counter');
 assert.equal(longEnglish.x,withHeading.x,'More digits move the English counter');
 assert.ok(longRussian.fits&&longEnglish.fits&&longRussian.textX===longEnglish.textX,'Long counter position differs by locale');
 const counterCapacity=await js(`(()=>{
  const c=document.querySelector('#v3-count'),original=c.textContent;
  const s=document.querySelector('#editor-scroll').getBoundingClientRect(),results=[];
  const surface=document.querySelector('#editor-surface');
  const frame=surface.getBoundingClientRect();
  const radius=parseFloat(getComputedStyle(surface).borderTopRightRadius);
  try{
   for(const language of ['ru','en'])for(const digits of [5,6]){
    const number='9'.repeat(digits);
    c.textContent=language==='ru'?'Слова: '+number+' · Знаки: '+number:'Words: '+number+' · Chars: '+number;
    const range=document.createRange();range.selectNodeContents(c);
    const text=range.getBoundingClientRect(),box=c.getBoundingClientRect();
    results.push({language,digits,anchor:s.right-text.left,size:getComputedStyle(c).fontSize,fits:text.right<=box.right,cornerClearance:frame.right-radius-text.right});
   }
   return results;
  }finally{c.textContent=original;}
 })()`);
 assert.ok(counterCapacity.every(({anchor,size,fits})=>anchor===136&&size==='9px'&&fits),'Five- and six-digit counts must fit at a fixed size and shared anchor: '+JSON.stringify(counterCapacity));
 assert.ok(counterCapacity.filter(({digits})=>digits===5).every(({cornerClearance})=>cornerClearance>=0),'Five-digit counts must end before the corner curve: '+JSON.stringify(counterCapacity));
 await setCountFixture(countFixture,withHeading.text);
 assert.deepEqual(await writingInset(),{left:18,right:20,top:16},'The heading must include the fixed optical offset');
 assert.equal(await js("getComputedStyle(document.querySelector('#v3-count')).color"),'rgb(86, 86, 97)');
 await js("document.body.classList.remove('light')");await shot('28-counter-heading-dark');
 assert.equal(await js("getComputedStyle(document.querySelector('#v3-count')).color"),'rgb(150, 150, 162)');
 await js("document.body.classList.add('light')");
 await settingsOpen();await click('#setting-show-title');await click('#dialog-confirm');await wait(dialogClosed);
 await wait(()=>js("document.querySelector('#note-title').hidden&&!document.querySelector('#v3-count').hidden"),'word count without heading');
 assert.deepEqual(await counterBox(),withHeading,'Counter should stay in the same place with the heading hidden');
 assert.deepEqual(await writingInset(),{left:18,right:20,top:19},'The untitled body must use the fixed writing insets');
 await js("document.body.classList.remove('light')");await shot('29-counter-no-heading-dark');
 await js("document.body.classList.add('light')");
 // Compare the actual text rectangles and wrapping with the same contents and viewport.
 win.setSize(740,480);await wait(()=>js('window.innerHeight<=600'),'word count at minimum window size');await delay(250);
 const layouts=await js(`(()=>{
  const e=document.querySelector('#editor'),s=document.querySelector('#editor-scroll'),t=document.querySelector('#note-title');
  const count=document.querySelector('#v3-count'),root=document.documentElement;
  const initial={html:e.innerHTML,top:s.scrollTop,title:t.hidden,counter:count.hidden,parts:[...count.childNodes],font:root.style.getPropertyValue('--font-size')};
  try{
   e.innerHTML='<p style="line-height:1"></p>';
   const p=e.firstElementChild;p.textContent='ываываываываыва'.repeat(25);
   count.textContent='Слова: 99999 · Знаки: 99999';s.scrollTop=0;
   const measure=()=>{
    const range=document.createRange();range.selectNodeContents(p);
    return {title:t.getBoundingClientRect().toJSON(),body:e.getBoundingClientRect().toJSON(),
     lines:[...range.getClientRects()].map(r=>r.toJSON()),scrollHeight:s.scrollHeight};
   };
   const result=[];
   for(const size of [10,17,35])for(const titled of [true,false]){
    root.style.setProperty('--font-size',size+'px');t.hidden=!titled;
    count.hidden=true;const without=measure();count.hidden=false;const withCount=measure();
    const countBox=count.getBoundingClientRect(),surface=s.getBoundingClientRect();
    const topOfWriting=titled?withCount.title.top:withCount.body.top;
    result.push({size,titled,without,withCount,anchor:surface.right-countBox.left,aboveText:countBox.bottom<=topOfWriting,top:countBox.top-surface.top});
   }
   return result;
  }finally{
   e.innerHTML=initial.html;t.hidden=initial.title;count.hidden=initial.counter;count.replaceChildren(...initial.parts);
   root.style.setProperty('--font-size',initial.font);s.scrollTop=initial.top;
  }
 })()`);
 for(const {size,titled,without,withCount,aboveText,top,anchor} of layouts){
  assert.deepEqual(withCount,without,'Counter moved or rewrapped content: '+size+'px, titled='+titled);
  assert.equal(top,4,'Counter should be positioned in the top inset');
  assert.equal(anchor,withHeading.x,'Counter should keep its left edge at the same distance from the right');
  assert.equal(aboveText,true,'Counter must fit above the first line even with dense text');
 }
 win.setBounds(priorBounds);await delay(350);
 // Reflow an unchanged note through the same BrowserWindow bounds changes used by the resize grip.
 {
  const start=win.getBounds(),oldHtml=await js("document.querySelector('#editor').innerHTML");
  const measure=()=>js(`(()=>{
   const e=document.querySelector('#editor'),p=e.querySelector('p'),s=document.querySelector('#editor-scroll');
   const range=document.createRange();range.selectNodeContents(p.firstChild);
   const lines=[...range.getClientRects()],text=e.getBoundingClientRect(),scroll=s.getBoundingClientRect();
   return {lines:lines.length,first:lines[0].width,text:e.textContent,breaks:e.querySelectorAll('br').length,
    left:text.left-scroll.left,right:scroll.right-text.right};
  })()`);
  const resizeEditor=async width=>{
   win.setBounds({...start,width});
   await wait(()=>js('innerWidth==='+width),'editor viewport after resize');
   const reading=await measure();assert.deepEqual([reading.left,reading.right],[18,20],'Writing insets must stay fixed during resize');return reading;
  };
  try{
   await js("document.querySelector('#editor').innerHTML='<p>'+'a'.repeat(1128)+'</p>'");
   const narrow=await resizeEditor(Math.max(740,start.width-110)),wide=await resizeEditor(start.width+115);
   assert.ok(narrow.lines>wide.lines&&narrow.first<wide.first,'Continuous text did not reflow during resize');
   assert.equal(narrow.text,wide.text);assert.equal(wide.breaks,0);
   await js("document.querySelector('#editor').innerHTML='<p>'+Array(12).fill('a'.repeat(54)).join('<br>')+'</p>'");
   const explicitWide=await measure(),explicitRestored=await resizeEditor(start.width);
   assert.equal(explicitWide.first,explicitRestored.first,'An explicit line must not expand into the next line');
   assert.equal(explicitRestored.breaks,11);assert.equal(explicitRestored.text,explicitWide.text);
  }finally{
   win.setBounds(start);
   await js("document.querySelector('#editor').innerHTML="+JSON.stringify(oldHtml));
  }
 }
 await settingsOpen();await click('#setting-count');await click('#setting-show-title');await click('#dialog-confirm');await wait(dialogClosed);
 for(const theme of ['dark','light']){
  await js("document.body.classList.toggle('light',"+(theme==='light')+")");
  for(const width of [120,150,185,240]){
   await js("document.querySelector('.window').style.setProperty('--sidebar-w','"+width+"px')");await delay(200);
   const geometry=await js("(()=>{const f=document.querySelector('.sidebar-footer').getBoundingClientRect(),bs=[...document.querySelectorAll('.sidebar-footer>button:not([hidden])')].map(b=>{const r=b.getBoundingClientRect();return {w:r.width,h:r.height,l:r.left,r:r.right};});return {left:f.left,right:f.right,bs};})()");
   assert.equal(geometry.bs.length,5);for(const b of geometry.bs){assert.ok(Math.abs(b.w-b.h)<=1,'Footer button not circular '+JSON.stringify(geometry));assert.ok(b.l>=geometry.left-1&&b.r<=geometry.right+1,'Footer overflow '+JSON.stringify(geometry));}
   assert.ok(Math.max(...geometry.bs.map(b=>b.w))-Math.min(...geometry.bs.map(b=>b.w))<=1,'Footer diameters differ');
   const rows=await js(`(()=>{
    const measure=s=>document.querySelector(s).getBoundingClientRect();
    const folder=measure('.v3-folder'),count=measure('.folder-count'),pin=measure('.note-bookmark');
    const more=measure('.note-row.pinned + .note-more'),divider=measure('.pinned-divider');
    const pinRow=measure('.note-row.pinned');
    return {overflow:count.right-folder.right,pinOverlap:pin.right-more.left,
     gapDelta:(divider.top+8-pinRow.bottom)-(folder.top-(divider.top+9)),height:Math.abs(pinRow.height-folder.height)};
   })()`);
   assert.ok(rows.overflow<=0&&rows.pinOverlap<=1&&rows.height<=1&&Math.abs(rows.gapDelta)<=2,JSON.stringify({theme,width,rows}));
   const handleGap=await js("document.querySelector('.sidebar-tab').getBoundingClientRect().left-document.querySelector('.note-row').getBoundingClientRect().right");
   assert.ok(handleGap>=0,'Panel handle must not cover note cards at '+theme+' / '+width);
  }
 }
 await js("document.querySelector('.window').style.setProperty('--sidebar-w',"+JSON.stringify(originalSidebar)+")");await delay(200);
 win.focus();win.webContents.focus();await delay(150);
 const paint=selector=>js("(()=>{const s=getComputedStyle(document.querySelector("+JSON.stringify(selector)+"));return [s.backgroundColor,s.backgroundImage,s.borderColor,s.boxShadow].join('|');})()");
 const moveTo=async selector=>{
  const query='document.querySelector('+JSON.stringify(selector)+')';
  const p=await js(`(()=>{const e=${query},r=e.getBoundingClientRect(),clip=e.closest('#editor-scroll')?.getBoundingClientRect();
   return {x:Math.round((Math.max(r.left,clip?.left??0)+Math.min(r.right,clip?.right??innerWidth))/2),
    y:Math.round((Math.max(r.top,clip?.top??0)+Math.min(r.bottom,clip?.bottom??innerHeight))/2)};})()`);
  await wait(async()=>{win.webContents.sendInputEvent({type:'mouseMove',...p});await delay(60);return js(query+".matches(':hover')");},'pointer reaches '+selector);
  await delay(160);
 };
 for(const selector of ['#menu-toggle','#add-folder','#v3-tools-toggle']){
  await moveTo('#editor');const before=await paint(selector);await moveTo(selector);assert.notEqual(await paint(selector),before,'No visible light hover: '+selector);
 }
 // The tab keeps one shape and anchor through focus, hover, dragging and collapse.
 const tabGeometry=()=>js(`(()=>{
  const b=document.querySelector('#sidebar-tab'),panel=document.querySelector('.sidebar'),style=getComputedStyle(b);
  const r=b.getBoundingClientRect(),p=panel.getBoundingClientRect(),g=b.querySelector('svg').getBoundingClientRect();
  return {w:r.width,h:r.height,radius:style.borderRadius,anchor:r.right-p.right,mid:(r.top+r.bottom-p.top-p.bottom)/2,
   dx:(r.left+r.right-g.left-g.right)/2,dy:(r.top+r.bottom-g.top-g.bottom)/2,
   hit:document.elementFromPoint(r.left+4,(r.top+r.bottom)/2)?.closest('button')?.id};
 })()`);
 const expectCollapsed=value=>wait(()=>js("document.querySelector('.sidebar').classList.contains('collapsed')==="+value));
 for(const theme of ['dark','light']){
  await js("document.body.classList.toggle('light',"+(theme==='light')+")");
  let openGeometry;
  for(const collapsed of [false,true]){
   await moveTo('#editor');
   const rest=await paint('#sidebar-tab'),geometry=await tabGeometry();
   assert.deepEqual(geometry,{w:24,h:42,radius:'12px',anchor:15,mid:0,dx:0,dy:0,hit:'sidebar-tab'},'Tab alignment: '+theme+' / '+collapsed);
   if(collapsed)assert.deepEqual(geometry,openGeometry);else openGeometry=geometry;
   await moveTo('#sidebar-tab');
   const hovered=await paint('#sidebar-tab');
   assert.notEqual(hovered,rest,'No visible sidebar hover: '+theme+' / '+collapsed);
   assert.deepEqual(await tabGeometry(),geometry,'Hover must preserve tab geometry');
   if(collapsed){
    assert.equal(await js("(()=>{const side=document.querySelector('.sidebar'),outer=document.querySelector('.editor-outer');return side.parentElement===outer.parentElement&&[side,outer].every(e=>{const c=getComputedStyle(e);return c.backgroundColor==='rgba(0, 0, 0, 0)'&&c.backgroundImage==='none';});})()"),true,'Collapsed gutter should have one continuous workarea background');
    await shot('24-sidebar-collapsed-hover-'+theme);
   }
   const chevron=await js("getComputedStyle(document.querySelector('#sidebar-tab svg')).transform");
   assert.equal(chevron,collapsed?'matrix(-1, 0, 0, -1, 0, 0)':'none');
   const point=await js("(()=>{const r=document.querySelector('#sidebar-tab').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()");
   win.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1,modifiers:['leftbuttondown']});
   await wait(async()=>await paint('#sidebar-tab')!==hovered,'visible pressed state on the tab');
   assert.deepEqual(await tabGeometry(),geometry,'Pressing must preserve tab geometry');
   win.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});
   await expectCollapsed(!collapsed);await delay(220);
  }
  await moveTo('#editor');
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});
  await js("document.querySelector('#sidebar-tab').focus()");
  await wait(()=>js("document.querySelector('#sidebar-tab').matches(':focus-visible')&&getComputedStyle(document.querySelector('#sidebar-tab')).outlineWidth==='2px'"),'visible keyboard focus on the tab');
  assert.deepEqual(await tabGeometry(),openGeometry,'Keyboard focus must preserve tab geometry');
  await shot('25-sidebar-keyboard-focus-'+theme);
  await js("document.querySelector('#sidebar-tab').blur()");
  const seam=await js("(()=>{const r=document.querySelector('#sidebar-resizer').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/4)};})()");
  const sidebarWidth=()=>js("document.querySelector('.sidebar').getBoundingClientRect().width");
  const beforeDrag=await sidebarWidth();
  win.webContents.sendInputEvent({type:'mouseDown',...seam,button:'left',clickCount:1,modifiers:['leftbuttondown']});
  await wait(()=>js("document.body.classList.contains('sidebar-resizing')"),'sidebar drag starts outside the tab');
  await wait(()=>js("getComputedStyle(document.querySelector('#sidebar-resizer'),'::after').backgroundColor!=='rgba(0, 0, 0, 0)'"),'visible drag track');
  const track=await js(`(()=>{
   const h=document.querySelector('#sidebar-resizer'),tab=document.querySelector('#sidebar-tab'),b=tab.getBoundingClientRect(),r=h.getBoundingClientRect();
   const x=r.left+4.5,hit=y=>document.elementFromPoint(x,y)?.id;
   return {above:hit(b.top-.5),below:hit(b.bottom+.5),center:hit((b.top+b.bottom)/2)};
  })()`);
  assert.equal(track.above,'sidebar-resizer','Resize track stops above the button');
  assert.equal(track.below,'sidebar-resizer','Resize track stops below the button');
  assert.equal(track.center,'sidebar-tab','Sidebar button must cover the track');
  await shot('27-sidebar-resize-track-'+theme);
  win.webContents.sendInputEvent({type:'mouseMove',x:seam.x-20,y:seam.y,modifiers:['leftbuttondown']});
  await wait(async()=>await sidebarWidth()<beforeDrag-8,'sidebar visibly resizes while dragging');
  assert.ok((await tabGeometry()).hit==='sidebar-tab','The tab must stay above the drag track');
  win.webContents.sendInputEvent({type:'mouseMove',...seam,modifiers:['leftbuttondown']});await delay(80);
  win.webContents.sendInputEvent({type:'mouseUp',...seam,button:'left',clickCount:1});
  await wait(()=>js("!document.body.classList.contains('sidebar-resizing')"),'sidebar drag ends');
 }
 await moveTo('#editor');
 await click('#search-toggle');
 await js("document.querySelector('#search-query').value='Smoke'");
 await click('#sidebar-tab');
 assert.equal(await js("getComputedStyle(document.querySelector('#sidebar-search')).display"),'none','Collapsed sidebar must hide all search controls');
 await click('#sidebar-tab');
 assert.equal(await js("document.querySelector('#search-query').value"),'Smoke','Reopening sidebar must preserve the search query');
 await click('#sidebar-tab');
 await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'f',code:'KeyF',ctrlKey:true,bubbles:true,cancelable:true}))");
 assert.equal(await js("document.activeElement.id"),'search-query','Ctrl+F must reveal and focus the retained search');
 assert.equal(await js("document.querySelector('#search-query').value"),'Smoke');
 const scopeFrame=await js(`(()=>{
  const group=document.querySelector('.search-scope'),frame=getComputedStyle(group);
  const divider=getComputedStyle(document.querySelector('.sidebar-footer'),'::before').backgroundColor;
  return {width:frame.borderTopWidth,color:frame.borderTopColor,divider,buttons:[...group.children].map(button=>getComputedStyle(button).borderTopWidth)};
 })()`);
 assert.equal(scopeFrame.width,'1px','The search scope group has a shared border');
 assert.equal(scopeFrame.color,scopeFrame.divider,'The shared search scope border uses the light divider color');
 assert.deepEqual(scopeFrame.buttons,['0px','0px','0px'],'Individual scope buttons have no border');
 const projectScope='[data-search-scope="project"]';
 const scopePoint=await js(`(()=>{const r=document.querySelector('${projectScope}').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
 const scopeIdle=await paint(projectScope);
 await moveTo(projectScope);
 const scopeHovered=await paint(projectScope);
 assert.notEqual(scopeHovered,scopeIdle,'Light search scope must show hover');
 win.webContents.sendInputEvent({type:'mouseDown',...scopePoint,button:'left',clickCount:1});
 await wait(()=>js(`document.querySelector('${projectScope}').matches(':active')`),'search scope pointer down');
 assert.equal(await paint(projectScope),scopeHovered,'Holding the pointer keeps the hover fill until selection');
 win.webContents.sendInputEvent({type:'mouseUp',...scopePoint,button:'left',clickCount:1});
 await wait(()=>js(`document.querySelector('${projectScope}').getAttribute('aria-pressed')==='true'`),'search scope selection');
 const scopeSelected=await paint(projectScope);
 await moveTo('#editor');
 assert.notEqual(scopeSelected,scopeHovered,'Light search scope must distinguish selection from hover');
 assert.notEqual(scopeSelected,scopeIdle,'Light search scope must show selection when idle');
 assert.equal(await paint(projectScope),scopeSelected,'Hover must leave the selected fill unchanged');
 assert.equal(await js(`getComputedStyle(document.querySelector('${projectScope}')).boxShadow`),'none','Light search scope selection uses fill without an inset border');
 await click('[data-search-scope="note"]');
 await shot('31-search-scope-light');
 await click('#search-toggle');
 await click('#menu-toggle');await shot('10-main-menu-light');
 const menuLayout=await js("(()=>{const m=document.querySelector('#app-menu'),i=m.querySelector('[data-action=v3-import]'),e=m.querySelector('[data-action=export]');return {scroll:m.scrollHeight-m.clientHeight,next:i?.nextElementSibling===e,importIcon:i?.querySelector('use')?.getAttribute('href'),exportIcon:e?.querySelector('use')?.getAttribute('href'),exportText:e?.textContent.trim()};})()");
 assert.ok(menuLayout.scroll<=1&&menuLayout.next&&menuLayout.importIcon==='#i-import'&&menuLayout.exportIcon==='#i-export'&&menuLayout.exportText===((await js('document.documentElement.lang'))==='ru'?'Экспорт':'Export'),'Main menu order/icons: '+JSON.stringify(menuLayout));
 await click('#menu-toggle');
 await openTool('filter');await wait(dialogOpen);await shot('11-filter-light');
 await js("[...document.querySelectorAll('#dialog-options .v3-chip button')].find(b=>b.textContent==='Smoke tag').click()");
 await click('#dialog-confirm');await wait(dialogClosed);
 await wait(()=>js("!document.querySelector('#v3-filter-status').hidden"),'filter summary is visible');
 assert.equal(await js("document.querySelector('#v3-filter-status').getBoundingClientRect().top-document.querySelector('.sidebar').getBoundingClientRect().top"),20);
 await click('#v3-filter-status button');await wait(()=>js("document.querySelector('#v3-filter-status').hidden"));await delay(250);
 await openTool('sort');await wait(dialogOpen);await shot('12-sort-light');
 const assertDropdown=async index=>{
  await js("document.querySelectorAll('.v3-options .glass-select-trigger')["+index+"].click()");await delay(150);
  const g=await js("(()=>{const l=document.querySelector('.v3-options .glass-select-list:not([hidden])'),t=l.previousElementSibling,w=document.querySelector('.window').getBoundingClientRect(),r=l.getBoundingClientRect();return {scroll:l.scrollHeight-l.clientHeight,top:r.top,triggerBottom:t.getBoundingClientRect().bottom,menuBottom:r.bottom,windowBottom:w.bottom};})()");
  assert.ok(g.scroll<=1,'Unnecessary dropdown scrollbar '+JSON.stringify(g));assert.ok(g.top>=g.triggerBottom-1,'Dropdown opens upwards');assert.ok(g.menuBottom<=g.windowBottom+1,'Dropdown overflows window: '+JSON.stringify(g));
 };
 const assertSettingsDropdown=async id=>{
  const selector='[data-select-trigger="'+id+'"]';await click(selector);await delay(120);
  const g=await js("(()=>{const t=document.querySelector("+JSON.stringify(selector)+"),l=t.nextElementSibling,w=document.querySelector('.window').getBoundingClientRect(),r=l.getBoundingClientRect();return {scroll:l.scrollHeight-l.clientHeight,top:r.top,triggerBottom:t.getBoundingClientRect().bottom,menuBottom:r.bottom,windowBottom:w.bottom,hidden:l.hidden};})()");
  assert.ok(!g.hidden&&g.scroll<=1&&g.top>=g.triggerBottom-1&&g.menuBottom<=g.windowBottom+1,'Settings dropdown layout '+id+': '+JSON.stringify(g));await click(selector);
 };
 await assertDropdown(0);await shot('17-sort-mode-light');await assertDropdown(1);await shot('18-sort-direction-light');
 await click('#dialog-cancel');await wait(dialogClosed);await delay(250);
 await click('#menu-toggle');await click('[data-action="v3-import"]');await wait(dialogOpen);await assertDropdown(0);await shot('19-import-source-light');await click('#dialog-cancel');await wait(dialogClosed);await delay(250);
 // Switch both locale and theme through the actual settings UI; dynamic menus must refresh.
 const setLanguageTheme=async(language,theme)=>{await settingsOpen();await click('[data-tab="application"]');await click('[data-select-trigger="setting-language"]');await click('[data-select-option="setting-language"][data-value="'+language+'"]');await click('[data-select-trigger="setting-theme"]');await click('[data-select-option="setting-theme"][data-value="'+theme+'"]');await click('#dialog-confirm');await wait(dialogClosed);await wait(()=>js("document.documentElement.lang==="+JSON.stringify(language)+"&&document.body.classList.contains('light')==="+(theme==='light')),'language/theme applied');};
 for(const [language,theme] of [['ru','light'],['ru','dark'],['en','dark'],['en','light']]){
  await setLanguageTheme(language,theme);
  await click('#v3-tools-toggle');
  const toolMenu=await js("(()=>{const m=document.querySelector('#v3-tools-menu');return {labels:[...m.querySelectorAll('button span')].map(x=>x.textContent.trim()),scroll:m.scrollHeight-m.clientHeight};})()");
  assert.deepEqual(toolMenu.labels,language==='ru'?['Фильтры','Сортировка','Теги']:['Filters','Sort','Tags'],'Dynamic tools menu locale mismatch');assert.ok(toolMenu.scroll<=1,'Tools menu scrolls: '+JSON.stringify(toolMenu));await click('#v3-tools-toggle');
  await click('#menu-toggle');const appLabels=await js("(()=>{const m=document.querySelector('#app-menu');return {import:m.querySelector('[data-action=v3-import]').textContent.trim(),export:m.querySelector('[data-action=export]').textContent.trim(),scroll:m.scrollHeight-m.clientHeight};})()");
  assert.equal(appLabels.import,language==='ru'?'Импорт':'Import');assert.equal(appLabels.export,language==='ru'?'Экспорт':'Export');assert.ok(appLabels.scroll<=1,'App menu scrolls: '+JSON.stringify(appLabels));await click('#menu-toggle');
  const scope=await js("[...document.querySelectorAll('.search-scope button')].map(x=>x.textContent.trim())");assert.deepEqual(scope,language==='ru'?['Заметка','Проект','Фильтр']:['Note','Project','Filter']);
  await openTool('sort');await wait(dialogOpen);await assertDropdown(0);await assertDropdown(1);await click('#dialog-cancel');await wait(dialogClosed);
  await openTool('filter');await wait(dialogOpen);for(let i=0;i<3;i++)await assertDropdown(i);await click('#dialog-cancel');await wait(dialogClosed);
  await click('#menu-toggle');await click('[data-action="v3-import"]');await wait(dialogOpen);await assertDropdown(0);await click('#dialog-cancel');await wait(dialogClosed);
  await settingsOpen();await click('[data-tab="editor"]');await assertSettingsDropdown('setting-editor-font');await click('[data-tab="application"]');
  for(const id of ['setting-theme','setting-language','setting-update'])await assertSettingsDropdown(id);
  await click('#dialog-cancel');await wait(dialogClosed);

 }
 // Verify note context ordering in the last language/theme combination.
 await js("(()=>{const r=[...document.querySelectorAll('#note-list .note-row')].find(x=>!x.querySelector('.note-bookmark'));r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:120,clientY:120}));})()");
 const contextOrder=await js("(()=>{const m=document.querySelector('#note-menu');return {actions:[...m.querySelectorAll(':scope>button')].filter(b=>!b.hidden).map(b=>b.dataset.noteAction),scroll:m.scrollHeight-m.clientHeight};})()");
 const {actions}=contextOrder;
 assert.equal(actions[0],'v3-move');
 assert.equal(actions[actions.indexOf('rename')+1],'read-only','Read-only must be immediately below Rename');
 assert.equal(actions[actions.indexOf('duplicate')+1],'v3-tags','Tags must be immediately below Duplicate');
 assert.ok(contextOrder.scroll<=1,'Note context menu scrolls: '+JSON.stringify(contextOrder));
 await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
 await click('#menu-toggle');await click('[data-action="about"]');await wait(dialogOpen);await shot('14-about-light');await click('#dialog-confirm');await wait(dialogClosed);await delay(250);
 // Real editor behavior: bare domain is recognized without Enter or Space;
 // Enter at the end of styled content starts a plain paragraph.
 assert.equal(await js("(()=>{const ed=document.querySelector('#editor');ed.focus();ed.innerHTML='<p></p>';const range=document.createRange();range.selectNodeContents(ed.firstElementChild);range.collapse(true);window.getSelection().removeAllRanges();window.getSelection().addRange(range);return document.execCommand('insertText',false,'example.co.uk');})()"),true);
 await wait(()=>js("document.querySelector('#editor a')?.getAttribute('href')==='https://example.co.uk/'"),'bare-domain link recognition');
 console.log('PASS editor bare-domain recognition');
 // Incremental input with a pause after an already valid hostname.
 await js("(()=>{const ed=document.querySelector('#editor');ed.focus();ed.innerHTML='<p></p>';const r=document.createRange();r.selectNodeContents(ed.firstElementChild);r.collapse(true);window.getSelection().removeAllRanges();window.getSelection().addRange(r);return document.execCommand('insertText',false,'https://www.example');})()");
 await wait(()=>js("document.querySelector('#editor a')?.getAttribute('href')==='https://www.example/'"),'initial automatic link');
 await js("document.execCommand('insertText',false,'.co.uk')");
 await wait(()=>js("document.querySelector('#editor a')?.getAttribute('href')==='https://www.example.co.uk/'"),'complete domain after pause');
 assert.equal(await js("document.querySelector('#editor a').textContent"),'https://www.example.co.uk');
 // Check the real trusted main-process handler without launching a network browser.
 const originalOpenExternal=shell.openExternal;let requestedUrl='';
 try{
  shell.openExternal=async url=>{requestedUrl=url;};
  await js("(()=>{const a=document.querySelector('#editor a'),r=document.createRange();r.selectNodeContents(a);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0}));})()");
  await wait(()=>requestedUrl==='https://www.example.co.uk/','ordinary click external browser request');
  requestedUrl='';await js("document.querySelector('#editor a').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}))");
  await wait(()=>requestedUrl==='https://www.example.co.uk/','Ctrl+click external browser request');
 }finally{shell.openExternal=originalOpenExternal;}
 await wait(()=>js("!document.querySelector('#edit-undo').disabled"),'undo enabled');
 await click('#edit-undo');await wait(()=>js("!document.querySelector('#edit-redo').disabled"),'redo enabled');
 const historyColors=await js("(()=>{const b=document.querySelector('#edit-redo'),u=document.querySelector('#edit-undo'),s=getComputedStyle(b),us=getComputedStyle(u);return {opacity:s.opacity,stroke:getComputedStyle(b.querySelector('svg')).stroke,color:s.color,undoOpacity:us.opacity,undoStroke:getComputedStyle(u.querySelector('svg')).stroke,undoColor:us.color,undoDisabled:u.disabled,redoDisabled:b.disabled};})()");
 assert.equal(historyColors.opacity,'1');assert.equal(historyColors.stroke,historyColors.color);if(!historyColors.undoDisabled)assert.deepEqual([historyColors.opacity,historyColors.stroke,historyColors.color],[historyColors.undoOpacity,historyColors.undoStroke,historyColors.undoColor],'Enabled Undo and Redo must have identical paint');
 await click('#edit-redo');await wait(()=>js("document.querySelector('#editor a')?.getAttribute('href')==='https://www.example.co.uk/'"),'redo restores complete link');
 console.log('PASS incremental domain, trusted external browser request and enabled light-theme redo');
 await js("(()=>{const ed=document.querySelector('#editor');ed.focus();ed.innerHTML='<p><strong>Bold</strong></p>';const range=document.createRange();range.selectNodeContents(ed.firstElementChild);range.collapse(false);window.getSelection().removeAllRanges();window.getSelection().addRange(range);ed.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));return true;})()");
 assert.equal(await js("document.querySelector('#editor').lastElementChild.outerHTML"),'<p><br></p>');
 console.log('PASS plain paragraph after formatted text');
 await js("window.nocturneNotes.captureOpen()");const capture=await wait(()=>BrowserWindow.getAllWindows().find(w=>w!==win&&w.isVisible()));
 await wait(()=>capture.webContents.executeJavaScript("!document.querySelector('#title').disabled"));
 assert.equal(capture.isMenuBarVisible(),false);await shot('13-capture-light',capture);
 const captureCenter=await capture.webContents.executeJavaScript("(()=>{const b=document.querySelector('#close').getBoundingClientRect(),g=document.querySelector('#close svg').getBoundingClientRect();return [Math.abs(b.left+b.width/2-g.left-g.width/2),Math.abs(b.top+b.height/2-g.top-g.height/2)];})()");assert.ok(captureCenter.every(v=>v<=.5),'Capture close glyph not centered');
 await capture.webContents.executeJavaScript("(()=>{const b=document.querySelector('#body');b.value='Synthetic retained draft';b.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#close').click();})()");await wait(()=>capture.isDestroyed());
 await js("window.nocturneNotes.captureOpen()");const reopened=await wait(()=>BrowserWindow.getAllWindows().find(w=>w!==win&&w.isVisible()));
 await wait(()=>reopened.webContents.executeJavaScript("!document.querySelector('#body').disabled"));
 assert.equal(await reopened.webContents.executeJavaScript("document.querySelector('#body').value"),'Synthetic retained draft');
 await reopened.webContents.executeJavaScript("document.querySelector('#discard').click();document.querySelector('#keep').click()");
 assert.equal(await reopened.webContents.executeJavaScript("document.querySelector('#body').value"),'Synthetic retained draft');
 await reopened.webContents.executeJavaScript("document.querySelector('#discard').click();document.querySelector('#remove').click()");await wait(()=>reopened.isDestroyed());
 await js("window.nocturneNotes.captureOpen()");const cleared=await wait(()=>BrowserWindow.getAllWindows().find(w=>w!==win&&w.isVisible()));
 await wait(()=>cleared.webContents.executeJavaScript("!document.querySelector('#body').disabled"));
 assert.equal(await cleared.webContents.executeJavaScript("document.querySelector('#body').value"),'');
 await cleared.webContents.executeJavaScript("document.querySelector('#close').click()");await wait(()=>cleared.isDestroyed());
 console.log('PASS capture close retains draft; cancelled discard preserves it; confirmed discard clears it');
 const visibility=[];win.on('hide',()=>visibility.push('hide'));win.on('show',()=>visibility.push('show'));
 win.minimize();await wait(()=>win.isMinimized(),'window minimize');visibility.length=0;main.showWindow();
 await wait(()=>win.isVisible()&&!win.isMinimized(),'global shortcut restore');await delay(250);
 assert.equal(visibility.includes('hide'),false,'Window activation must not hide between restore and focus');
 win.hide();await wait(()=>!win.isVisible(),'window hide');visibility.length=0;main.showWindow();
 await wait(()=>win.isVisible(),'global shortcut show');await delay(250);
 assert.equal(visibility.includes('hide'),false,'Repeated window activation must not flash or hide the window');
 assert.equal(win.getOpacity(),1,'Window must finish alpha reveal fully visible');
 win.hide();main.showWindow();win.hide();await delay(250);assert.ok(!win.isVisible(),'Cancelled reveal must not show hidden window');
 main.showWindow();await wait(()=>win.isVisible()&&win.getOpacity()===1,'second reveal reaches full opacity');
 const accelerator='Ctrl+Alt+Shift+J';
 await js("window.nocturneNotes.updateSettings({showShortcut:true,showAccelerator:'"+accelerator+"'})");
 assert.equal(globalShortcut.isRegistered(accelerator),true,'Window shortcut was not registered');
 // Exercise the active-window branch even when the runner's desktop lacks foreground focus.
 const toggleFocused=()=>{
  const originallyFocused=win.isFocused;
  win.isFocused=()=>true;
  try{main.toggleMainWindow();}finally{win.isFocused=originallyFocused;}
 };
 toggleFocused();await wait(()=>win.isMinimized(),'second shortcut without tray minimizes the main window');
 main.toggleMainWindow();await wait(()=>win.isVisible()&&!win.isMinimized(),'shortcut restores the minimized main window');
 await js("window.nocturneNotes.updateSettings({minimizeToTray:true})");await delay(250);
 toggleFocused();await wait(()=>!win.isVisible()&&!win.isMinimized(),'second shortcut hides the main window into tray');
 assert.ok(main.getTray()&&!main.getTray().isDestroyed(),'Tray icon must remain available');
 main.toggleMainWindow();await wait(()=>win.isVisible()&&win.getOpacity()===1,'shortcut reopens the tray-hidden window');
 visibility.length=0;win.close();main.showWindow();await delay(1000);
 assert.ok(win.isVisible()&&!win.isDestroyed(),'Activation during tray close must preserve visible window');
 assert.equal(visibility.includes('hide'),false,'Late tray hide must not override activation');
 console.log('PASS idempotent global window activation, minimized restore, tray-hidden show and close/activation race');
 // Empty the root, select a folder, then exercise all three creation paths.
 const rootBefore=await js(`(async()=>{
  const api=window.nocturneNotes,project=(await api.bootstrap()).project;
  for(const row of project.notes)if(!row.pinned&&row.folderId===null)await api.moveNote(row.id,${JSON.stringify(note.folderId)});
  return (await api.bootstrap()).project.notes.filter(row=>!row.pinned&&row.folderId===null).length;
 })()`);
 assert.equal(rootBefore,0);
 win.webContents.reload();
 await wait(()=>!win.webContents.isLoading()&&js("!!document.querySelector('.v3-folder')"),'folder creation fixture reload');
 const activeFolder=async()=>js("(async()=>{const p=(await window.nocturneNotes.bootstrap()).project;return {id:p.activeId,folderId:p.notes.find(n=>n.id===p.activeId).folderId};})()");
 const forceFolderSelection=async()=>{
  const border=await js("getComputedStyle(document.querySelector('.v3-folder')).borderColor");
  await click('.v3-folder');
  await wait(()=>js("document.querySelector('.v3-folder').classList.contains('selected')"),'select folder');
  assert.equal(await js("getComputedStyle(document.querySelector('.v3-folder')).borderColor"),border,'Selecting a folder must keep its ordinary border');
 };
 await forceFolderSelection();
 const prior=(await activeFolder()).id;
 await click('#add-note');
 const byButton=await wait(async()=>{const next=await activeFolder();return next.id!==prior&&next;},'root note from plus');
 assert.equal(byButton.folderId,null);
 await forceFolderSelection();
 await js("document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyN',ctrlKey:true,bubbles:true,cancelable:true}))");
 const byShortcut=await wait(async()=>{const next=await activeFolder();return next.id!==byButton.id&&next;},'root note from Ctrl+N');
 assert.equal(byShortcut.folderId,null);
 await js("document.querySelector('.v3-folder').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:50,clientY:80}))");
 await click('#v3-menu button');
 const byFolder=await wait(async()=>{const next=await activeFolder();return next.id!==byShortcut.id&&next;},'folder context note');
 assert.equal(byFolder.folderId,note.folderId);
 console.log('PASS table insertion, tag batch dialog, fixed settings tabs, theme persistence, custom controls and Quick Capture; UI screenshots saved');
 console.log('PASS actual Electron renderer, v3 startup, folder, note, tag, structured content persistence and table Tab boundary');app.exit(0);
})().catch(e=>{console.error(e);app.exit(1);});
