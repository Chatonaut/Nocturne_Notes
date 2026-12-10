'use strict';
(() => {
 const api=window.nocturneNotes;
 const $=s=>document.querySelector(s);
 const refs={win:$('#window'),menuToggle:$('#menu-toggle'),appMenu:$('#app-menu'),submenu:$('#submenu'),list:$('#note-list'),sidebar:$('#sidebar'),resizer:$('#sidebar-resizer'),sidebarTab:$('#sidebar-tab'),addNote:$('#add-note'),saveShortcut:$('#save-shortcut'),searchCounter:$('#search-counter'),searchNavigation:$('#search-navigation'),searchPrevious:$('#search-previous'),searchNext:$('#search-next'),searchToggle:$('#search-toggle'),searchPanel:$('#sidebar-search'),searchQuery:$('#search-query'),searchReplacement:$('#search-replacement'),searchScopeButtons:document.querySelectorAll('[data-search-scope]'),searchReplaceOne:$('#search-replace-one'),searchReplaceAll:$('#search-replace-all'),title:$('#note-title'),editor:$('#editor'),scroll:$('#editor-scroll'),toolbar:$('#floating-toolbar'),headingPopover:$('#heading-popover'),colorPopover:$('#color-popover'),context:$('#note-menu'),dialog:$('#dialog-backdrop'),dialogHeading:$('#dialog-heading'),dialogMessage:$('#dialog-message'),dialogInput:$('#dialog-input'),dialogOptions:$('#dialog-options'),dialogConfirm:$('#dialog-confirm'),dialogCancel:$('#dialog-cancel'),toast:$('#toast')};
 let searchOpen=false,searchScope='note',searchHits={groups:[],length:0},searchCursor=-1;
 let state=null,busy=false,saveTimer=null,savePromise=Promise.resolve(),activeContextId=null,preservedRange=null,dialogResolve=null,toastTimer=null;
  const {DEFAULT_SETTINGS,EDITOR_FONTS,BACKUP_INTERVALS}=window.NocturneSettings;
 const {text:translate,errorText,locale}=window.NocturneI18n;
 const t=key=>translate(settings.language,key);
 const bookmarkIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v17l-7-4.5L5 21Z"/></svg>';
 const lockIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3"/><rect x="4.5" y="10" width="15" height="11" rx="2.5"/><path d="M12 14v3"/></svg>';
 let lockPending=false,lockFailed=false,lockedHeading;
 const staticStrings=[];
 let settings={...DEFAULT_SETTINGS};
 const statuses=new Map(),revisions=new Map();
 let cachedPayload=null,formatPopoversReady=false;
 let recoveryTimer=null;
 let projectOperation=false,externalWaiting=false;
 const scrollOffsets=new Map();
 let shellStylesReady = Promise.resolve();
 // Keep the frozen reference unchanged; all new UI is an additive layer.
 const featuresReady=Promise.all([
  new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='undo-buffer.js';s.onload=resolve;s.onerror=reject;document.head.appendChild(s);}),
  new Promise((resolve,reject)=>{const s=document.createElement('link');s.rel='stylesheet';s.href='features.css';s.onload=resolve;s.onerror=reject;document.head.appendChild(s);})
 ]);
 let history=null,historyTimer=null,historyPending=false,historyRestoring=false,lastEditKey='',lastEditAt=0,focusMode=false,topmost=false;
 let appVersion='3.1.0';
 let undoButton,redoButton;
 function pathFor(node){const path=[];while(node&&node!==refs.editor){const parent=node.parentNode;if(!parent)return null;path.unshift(Array.prototype.indexOf.call(parent.childNodes,node));node=parent;}return node===refs.editor?path:null;}
 function nodeFor(path){let node=refs.editor;for(const i of path||[]){node=node.childNodes[i];if(!node)return null;}return node;}
 function editSnapshot(){
  const result={title:refs.title.dataset.automatic==='true'?'':refs.title.value||'Без названия',html:refs.editor.innerHTML,scroll:refs.scroll.scrollTop};
  if(document.activeElement===refs.title)result.selection={field:'title',start:refs.title.selectionStart,end:refs.title.selectionEnd};
  else {const s=window.getSelection();if(s?.rangeCount&&refs.editor.contains(s.anchorNode)&&refs.editor.contains(s.focusNode))result.selection={field:'body',anchor:pathFor(s.anchorNode),focus:pathFor(s.focusNode),a:s.anchorOffset,f:s.focusOffset};}
  return result;
 }
 function storedSnapshot(n){return {title:n.title,html:sanitizeHTML(n.html),scroll:scrollOffsets.get(n.id)||0};}
 function updateHistoryButtons(){if(!undoButton)return;undoButton.disabled=noteReadOnly()||!(historyPending||history?.can(state?.activeId,'undo'));redoButton.disabled=noteReadOnly()||historyPending||!history?.can(state?.activeId,'redo');}
 function commitHistory(){clearTimeout(historyTimer);historyTimer=null;if(historyPending&&history&&state?.activeId){historyPending=false;history.record(state.activeId,editSnapshot());}lastEditKey='';updateHistoryButtons();}
 function scheduleHistory(){
  if(!history||historyRestoring||busy||!state?.activeId)return;
  historyPending=true;clearTimeout(historyTimer);historyTimer=setTimeout(commitHistory,600);updateHistoryButtons();
 }
 function beforeEdit(e){
  if(!history||historyRestoring||busy||!state?.activeId)return;
  if(e.inputType==='historyUndo'||e.inputType==='historyRedo'){if(e.cancelable){e.preventDefault();applyHistory(e.inputType==='historyUndo'?'undo':'redo');}return;}
  if(e.isComposing)return;
  const key=e.target.id+':'+e.inputType,continuous=['insertText','deleteContentBackward','deleteContentForward','insertCompositionText'].includes(e.inputType);
  if(historyPending&&(!continuous||lastEditKey!==key||performance.now()-lastEditAt>600))commitHistory();
  if(!historyPending)history.resetCurrent(state.activeId,editSnapshot());
  lastEditKey=key;lastEditAt=performance.now();
 }
 function applyHistory(dir){
  if(!history||!state?.activeId||busy||editorFrozen())return;
  commitHistory();const value=history.move(state.activeId,dir);if(!value)return;
  const titleChanged=editorTitle()!==(value.title===''?'':nameOrFallback(value.title));
  historyRestoring=true;
  try{
   setEditorTitle(value.title);refs.editor.innerHTML=value.html;decorateMarkers();refs.scroll.scrollTop=value.scroll||0;
   preservedRange=null;refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;
   const s=value.selection;
   if(s?.field==='title'){refs.title.focus({preventScroll:true});refs.title.setSelectionRange(s.start,s.end);}
   else{refs.editor.focus({preventScroll:true});const sel=window.getSelection(),a=s?.anchor&&nodeFor(s.anchor),f=s?.focus&&nodeFor(s.focus);
    if(a&&f){try{sel.setBaseAndExtent(a,s.a,f,s.f);}catch{sel.collapse(refs.editor,0);}}else sel.collapse(refs.editor,0);}
   queueSave();countV3();
   if(searchOpen&&refs.searchQuery.value.trim())refreshSearchMatches({keepUnchangedList:!titleChanged});
   else if(titleChanged){
    if(isV3()&&state.sortMode==='title'&&!readNote()?.pinned)renderList();
    else updateActiveRowTitle();
   }
  }finally{historyRestoring=false;updateHistoryButtons();}
 }
 function recordExternal(n,next){if(!history)return;if(!history.notes.has(n.id))history.resetCurrent(n.id,storedSnapshot(n));history.record(n.id,storedSnapshot({...n,...next}));}
 function toggleFocus(force){
  const next=typeof force==='boolean'?force:!focusMode;if(next===focusMode)return;
  if(next&&searchOpen)closeSearch();closeMenus();focusMode=next;refs.win.classList.toggle('focus-mode',focusMode);countV3();
  refs.editor.focus({preventScroll:true});
 }
 async function toggleTop(){
  try{
   topmost=await api.alwaysOnTop(!topmost);
   const b=$('#always-top');if(b){b.setAttribute('aria-pressed',String(topmost));b.title=t(topmost?'Отключить поверх всех окон · Ctrl+Shift+T':'Поверх всех окон · Ctrl+Shift+T');b.setAttribute('aria-label',b.title);}
   toast(topmost?'Поверх всех окон':'Обычный режим окна');
  }catch(e){report(e)}
 }
 function installFeatureUI(){
  const icons={undo:'M9 7 4 12l5 5 M4 12h10a5 5 0 0 1 5 5',redo:'M15 7 20 12l-5 5 M20 12H10a5 5 0 0 0-5 5',copy:'M9 9h11v11H9z M15 9V4H4v11h5',focus:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',pin:'M16 3 21 8 18 9 15 13 15 16 13 18 6 11 8 9 11 9 15 6 16 3M9.5 14.5 3 21'};
  function icon(key){return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[key]+'"/></svg>';}
  const group=document.createElement('div');group.className='edit-history no-drag';group.setAttribute('aria-label','Отмена и повтор');
  for(const [key,label] of [['undo','Отменить · Ctrl+Z'],['redo','Повторить · Ctrl+Y']]){
   const b=document.createElement('button');b.type='button';b.id='edit-'+key;b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon(key);b.disabled=true;b.addEventListener('pointerdown',e=>e.preventDefault());b.addEventListener('click',()=>applyHistory(key));group.appendChild(b);
  }
  document.querySelector('.drag-space').before(group);undoButton=$('#edit-undo');redoButton=$('#edit-redo');
  const add=(menu,attr,key,label,markup,before)=>{const b=document.createElement('button');b.type='button';b.setAttribute(attr,key);b.setAttribute('role','menuitem');b.innerHTML=markup+'<span>'+label+'</span>';menu.insertBefore(b,before);return b;};
  add(refs.context,'data-note-action','duplicate','Дублировать',icon('copy'),refs.context.querySelector('[data-note-action="move-up"]'));
  add(refs.context,'data-note-action','pin-note','Закрепить',bookmarkIcon,refs.context.querySelector('[data-note-action="move-up"]'));
  refs.context.querySelector('[data-note-action="rename"] kbd')?.remove(); // F2 itself remains supported.
  refs.context.querySelectorAll('button > span').forEach(label=>label.classList.add('context-label'));
  refs.context.querySelector('[data-note-action="delete"] span').textContent='Удалить';
  // Preserve the menu's original SVG viewport and stroke styling.
  for(const [action,d] of [['move-up','m5 15 7-7 7 7'],['move-down','m5 9 7 7 7-7']]){
   const svg=refs.context.querySelector('[data-note-action="'+action+'"] svg');
   svg.setAttribute('viewBox','0 0 24 24');svg.innerHTML='<path d="'+d+'"/>';
  }
  const settingsRow=refs.appMenu.querySelector('[data-action="settings"]');
  if(api.isDesktop){
   const shield='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5c0 5.1 3.1 8.2 7.5 10 4.4-1.8 7.5-4.9 7.5-10V6L12 3Z"/><path d="m9 12 2 2 4-4"/></svg>';
   const row=add(refs.appMenu,'data-action','protection','Защита проекта',shield,refs.appMenu.querySelector('[data-action="export"]'));
   row.insertAdjacentHTML('beforeend','<svg class="chevron"><use href="#i-chevron-right"/></svg>');
  }
  add(refs.appMenu,'data-action','trash','Корзина','<svg><use href="#i-trash"/></svg>',settingsRow);
  // Only the SVG path changes; keep the approved menu glyph size and styling.
  $('#i-trash path').setAttribute('d','M3 6h18M8 6l1-3h6l1 3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13M10 10v7M14 10v7');
  lockedHeading=document.createElement('div');lockedHeading.id='locked-project-title';lockedHeading.className='note-title locked-project-title';lockedHeading.setAttribute('role','heading');lockedHeading.setAttribute('aria-level','1');lockedHeading.hidden=true;lockedHeading.innerHTML=lockIcon+'<span></span>';refs.title.after(lockedHeading);
  const quick=document.createElement('div');quick.className='quick-window-actions no-drag';
  for(const [id,key,label,fn] of [['panic-lock','lock','Установить пароль · Ctrl+Shift+L',()=>void toggleProjectLock()],['focus-mode','focus','Режим концентрации · F11',()=>toggleFocus()],['always-top','pin','Поверх всех окон · Ctrl+Shift+T',()=>void toggleTop()]]){
   if((id==='always-top'||id==='panic-lock')&&!api.isDesktop)continue;
   const b=document.createElement('button');b.id=id;b.type='button';b.className='glass-round';b.title=label;b.setAttribute('aria-label',label);b.innerHTML=key==='lock'?lockIcon:icon(key);
   if(id==='panic-lock')b.disabled=true;
   if(id==='always-top')b.setAttribute('aria-pressed','false');
   b.addEventListener('pointerdown',e=>e.preventDefault());b.addEventListener('click',fn);quick.appendChild(b);
  }
  document.querySelector('.window-controls').before(quick);
  if(api.isDesktop)void api.alwaysOnTop().then(v=>{topmost=v;$('#always-top').setAttribute('aria-pressed',String(v));}).catch(report);
 }
 async function duplicateNote(id){return runProjectTask(()=>duplicateNoteTask(id));}
 async function duplicateNoteTask(id){if(!await flush())return;try{const p=await api.duplicateNote(id);syncProject(p,true);toast('Копия создана');}catch(e){report(e)}}
 async function trashDialog(){return runProjectTask(()=>trashDialogTask());}
 async function trashDialogTask(){
  if(!await flush())return;
  try{
   for(;;){
    const entries=await api.listTrash();let action=null;
    refs.dialog.classList.add('trash-open');
    const promise=dialogBox({title:'Корзина',message:t(entries.length?'Удаленные заметки этого проекта':'Корзина пуста'),hideCancel:true,confirm:'Закрыть',optionsHtml:entries.length?'<div id="trash-list"></div>':''});
    const list=$('#trash-list');
    if(list){
     const addButton=(parent,label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=t(label);b.addEventListener('click',()=>{action=fn;resolveDialog(true);});parent.appendChild(b);};
     for(const item of entries){
      const row=document.createElement('div');row.className='trash-row';const copy=document.createElement('div');copy.className='trash-copy';const title=document.createElement('strong');title.textContent=displayNoteName(item.title);const date=document.createElement('small');date.textContent=new Date(item.deletedAt).toLocaleString(locale(settings.language));copy.append(title,date);row.appendChild(copy);
      addButton(row,'Восстановить',async()=>{syncProject(await api.restoreTrash(item.id),true);toast('Заметка восстановлена');});
      addButton(row,'Удалить',async()=>{if(await dialogBox({title:'Удалить навсегда?',message:item.title,confirm:'Удалить'}))await api.purgeTrash(item.id);});list.appendChild(row);
     }
     addButton(list,'Очистить корзину',async()=>{if(await dialogBox({title:'Очистить корзину?',message:t('Все удаленные заметки будут удалены окончательно'),confirm:'Очистить'}))await api.purgeTrash(null);});
    }
    await promise;refs.dialog.classList.remove('trash-open');if(!action)break;await action();
   }
  }catch(e){report(e)}finally{refs.dialog.classList.remove('trash-open')}
 }

 if(api.isDesktop){
  document.body.classList.add('is-electron');
  // The approved style sheets remain byte-for-byte unchanged; load a Windows-
  // only backing correction before announcing that the first frame is ready.
  shellStylesReady = new Promise(resolve=>{
   const sheet=document.createElement('link');sheet.rel='stylesheet';sheet.href='windows-shell.css';
   sheet.onload=resolve;sheet.onerror=()=>{console.error('Windows shell stylesheet unavailable');resolve()};
   document.head.appendChild(sheet);
  });
 }
 function applySettings(){
  refs.win.style.setProperty('--editor-font-family',(EDITOR_FONTS[settings.editorFont]||EDITOR_FONTS.segoe).family);
  document.documentElement.style.setProperty('--font-size',settings.fontSize+'px');
  refs.win.classList.remove('small-note-title');
  refs.win.style.setProperty('--note-title-size',settings.titleSize+'px');
  refs.win.style.setProperty('--note-title-line',Math.max(30,Math.ceil(settings.titleSize*1.25))+'px');
  document.documentElement.style.setProperty('--line-height',String(settings.lineHeight));
  document.documentElement.style.setProperty('--paragraph-gap',Math.max(.15,.24+(settings.lineHeight-1.1)*(.48/.54)).toFixed(3)+'em');
  document.body.classList.toggle('light',settings.theme==='light');
   refs.title.hidden=!settings.showNoteTitle||!!state?.locked||lockPending;
   countV3();
  refs.editor.spellcheck=!!settings.spellcheckEnabled;
  if(!settings.formatToolbarEnabled){refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;}
  syncSidebarWidth();
  renderSaveIndicator();
  syncAttachmentButton();
  if(attachmentOpen)drawAttachmentPanel();
 }
 // Register only application-owned static strings, before any project data is rendered.
 // Never scan the editor, note list, project names, recovery data or user input.
 function translateLabel(value){
  for(const prefix of ['Уменьшить: ','Увеличить: '])if(value.startsWith(prefix))return t(prefix)+t(value.slice(prefix.length));
  if(/^Цвет \d+$/.test(value))return t('Цвет ')+value.slice(5);
  return t(value);
 }
 function localizeTree(root,remember=false){
  const keys=window.NocturneI18n.EN;
  const isKey=s=>Object.hasOwn(keys,s)||/^(?:Уменьшить: |Увеличить: |Цвет \d+$)/.test(s);
  const apply=(value,set)=>{if(!isKey(value))return;if(remember)staticStrings.push({value,set});set(translateLabel(value));};
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  for(let n=walker.nextNode();n;n=walker.nextNode()){
   if(n.parentElement?.closest('script,style,#editor,#note-list,#project-caption'))continue;
   const node=n,raw=node.nodeValue,key=raw.trim();
   apply(key,value=>{node.nodeValue=raw.replace(key,()=>value);});
  }
  for(const el of root.querySelectorAll('[title],[aria-label],[placeholder],[data-placeholder],[alt]')){
   if(el.closest('#editor,#note-list,#project-caption')&&el.id!=='editor')continue;
   for(const attr of ['title','aria-label','placeholder','data-placeholder','alt'])if(el.hasAttribute(attr))apply(el.getAttribute(attr),value=>el.setAttribute(attr,value));
  }
 }
 function applyLanguage(){
  document.documentElement.lang=settings.language;
  for(const {value,set} of staticStrings)set(translateLabel(value));
  refs.title.placeholder=refs.title.dataset.automatic==='true'?displayNoteName(''):t('Без названия');
  if(refs.sidebar.classList.contains('collapsed'))refs.sidebarTab.title=t('Показать список заметок');else refs.sidebarTab.title=t('Скрыть список заметок');
  refs.sidebarTab.setAttribute('aria-label',refs.sidebarTab.title);
  $('#max-btn').title=t(refs.win.classList.contains('is-maximized')?'Восстановить размер':'Развернуть');
  const pin=$('#always-top');if(pin){pin.title=t(topmost?'Отключить поверх всех окон · Ctrl+Shift+T':'Поверх всех окон · Ctrl+Shift+T');pin.setAttribute('aria-label',pin.title);}
  if(formatPopoversReady)fillFormatPopovers();
  document.querySelectorAll('[data-i18n-ru][data-i18n-en]').forEach(el=>{const value=L(el.dataset.i18nRu,el.dataset.i18nEn),target=el.querySelector('[data-i18n-label]');if(target)target.textContent=value;else el.textContent=value;});
  document.querySelectorAll('[data-i18n-title-ru][data-i18n-title-en]').forEach(el=>{el.title=L(el.dataset.i18nTitleRu,el.dataset.i18nTitleEn);el.setAttribute('aria-label',el.title);});
  if(state){updateProjectCaption(state);updateProtectionUI();if(searchOpen)refreshSearchMatches();else renderList();renderSaveIndicator();}
 }
 function toast(s,{bottom=false}={}){
  refs.toast.toggleAttribute('data-bottom',bottom);refs.toast.textContent=t(s);refs.toast.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>refs.toast.hidden=true,3000);
 }
 function report(err){const message=errorText(settings.language,err);console.error('Editor operation failed:',message);toast(message);}
 const readNote=()=>state?.notes.find(n=>n.id===state.activeId);
 const noteReadOnly=()=>!!readNote()?.readOnly;
 const editorFrozen=()=>projectOperation||state?.locked||lockPending||noteReadOnly();
 function nameOrFallback(text){return String(text||'').trim()||'Без названия'}
 function displayNoteName(value){
  if(value==='')return settings.language==='ru'?'Новая заметка':'New note';
  const title=nameOrFallback(value);return title==='Без названия'?t('Без названия'):title;
 }
 function editorTitle(){return refs.title.dataset.automatic==='true'?'':nameOrFallback(refs.title.value);}
 function setEditorTitle(title){
  refs.title.dataset.automatic=String(title==='');
  refs.title.value=title==='Без названия'?'':title;
  refs.title.placeholder=title===''?displayNoteName(''):t('Без названия');
 }
 function sanitizeHTML(html){return window.NocturneContent.sanitizeDOM(html);}
 function notePayload(){
  const n=readNote();if(!n)return null;
  const revision=revisions.get(n.id)||0;
  if(cachedPayload?.id===n.id&&cachedPayload.revision===revision)return cachedPayload.value;
  const value={id:n.id,title:editorTitle(),html:sanitizeHTML(refs.editor.innerHTML),editGeneration:n.editGeneration};
  cachedPayload={id:n.id,revision,value};return value;
 }
 function activePayload(){
  try{return notePayload();}
  catch(error){const id=state?.activeId;if(noteStatus(id)!=='error')report(error);markStatus(id,'error');return null;}
 }
 function updateLocalNote(){const n=readNote();if(!n||busy||n.readOnly)return;const value=activePayload();if(value){n.title=value.title;n.html=value.html;}}
 function noteStatus(id){return statuses.get(id)||'saved'}
 function updateRowIndicator(row,active){
  const status=active&&settings.saveIndicatorsEnabled?noteStatus(row.dataset.id):null;
  if(status)row.dataset.saveStatus=status;
  else delete row.dataset.saveStatus;
 }
 function renderSaveIndicator(){
  if(!state)return;
  const active=refs.list.querySelector('.note-row.active');
  if(active)updateRowIndicator(active,true);
 }
 function updateActiveRowTitle(){
  const row=refs.list.querySelector('.note-row.active'),note=readNote();
  if(!row||!note)return;
  row.title=displayNoteName(note.title);row.querySelector('.note-row-label').textContent=row.title;
  row.parentElement.querySelector('.note-more').setAttribute('aria-label',L('Меню заметки','Note menu')+' · '+row.title);
 }
 function markStatus(id,status){if(statuses.get(id)===status)return;statuses.set(id,status);if(state?.activeId===id)renderSaveIndicator()}
 function queueRecovery(){
  if(!api.saveRecoveryDraft)return;
  clearTimeout(recoveryTimer);
  recoveryTimer=setTimeout(()=>{
   recoveryTimer=null;const value=activePayload();if(!value||noteReadOnly())return;
   const project=state,revision=revisions.get(value.id)||0;
   const work=savePromise.then(()=>{
    if(state!==project||(revisions.get(value.id)||0)!==revision||noteStatus(value.id)==='saved')return;
    return api.saveRecoveryDraft(value);
   });
   savePromise=work.catch(error=>{console.error('Recovery backup failed:',errorText(settings.language,error));toast('Не удалось создать восстановительный черновик')});
  },450);
 }
 function queueSave(){
  if(busy||!state?.activeId||noteReadOnly())return;
  const id=state.activeId;cachedPayload=null;revisions.set(id,(revisions.get(id)||0)+1);
  // Avoid serializing and sanitizing the full document for every keystroke.
  // Search needs current text immediately; recovery/save capture it on demand.
  const n=readNote();if(n)n.title=editorTitle();
   window.nocturneSearch.invalidate(id);
  markStatus(id,'pending');scheduleHistory();
  if(searchOpen)updateLocalNote();
  queueRecovery();clearTimeout(saveTimer);saveTimer=setTimeout(()=>void persistActive(),settings.autosaveMs);
 }
 async function persistActive(){
  clearTimeout(saveTimer);saveTimer=null;
  if(busy||!state||!state.activeId||noteReadOnly())return true;
  // No SQLite or recovery rewrite when the current revision is already saved.
  if(noteStatus(state.activeId)==='saved')return true;
  const value=activePayload();if(!value)return false;
  const n=readNote();if(n){n.title=value.title;n.html=value.html;}
  if(recoveryTimer){clearTimeout(recoveryTimer);recoveryTimer=null;}
  const id=value.id,revision=revisions.get(id)||0,owner=state;
  // Persist a fast recovery copy before the scheduled .ns write: even a failed
  // manual save must leave the latest edit recoverable.
  const promise=savePromise.then(async()=>{
   if(state!==owner)throw Error('Файл проекта изменился');
   if(api.saveRecoveryDraft){try{await api.saveRecoveryDraft(value)}catch(e){console.error('Recovery backup failed:',errorText(settings.language,e));}}
   if(state!==owner)throw Error('Файл проекта изменился');
   return api.updateNote(value);
  });
  savePromise=promise.catch(()=>{});
  try{const saved=await promise;if(state===owner&&(revisions.get(id)||0)===revision){const n=state.notes.find(x=>x.id===id);if(n&&saved?.updatedAt)n.updatedAt=saved.updatedAt;markStatus(id,'saved');}return state===owner;}
  catch(e){if(state===owner&&(revisions.get(id)||0)===revision)markStatus(id,'error');report(e);return false;}
 }
 async function flush(){
  if(!historyRestoring)commitHistory();
  for(;;){
   const project=state,id=state?.activeId,revision=revisions.get(id)||0;
   const ok=await persistActive();await savePromise;
   if(!ok||state!==project||state?.activeId!==id)return false;
   if((revisions.get(id)||0)===revision)return true;
  }
 }
 function syncProject(project,preserveHistory=false){
  commitHistory();if(!preserveHistory){history?.clear();scrollOffsets.clear();filters=resetFilters();selectedFolder=null;}
  if(searchOpen)closeSearch();
  state={...project,notes:project.notes.map(n=>({...n}))};
  statuses.clear();revisions.clear();window.nocturneSearch.clearCache();cachedPayload=null;clearTimeout(recoveryTimer);recoveryTimer=null;clearTimeout(saveTimer);saveTimer=null;
   savePromise=Promise.resolve();window.getSelection()?.removeAllRanges();
  updateProjectCaption(project);updateProtectionUI();
  renderList();renderNote();closeMenus();
 }
 function updateProjectCaption(project){
  const projectName=project.isDraft?t('Новый проект'):String(project.name||'').trim()||t('Без названия');
  refs.win.dataset.project=projectName;
  const projectCaption=$('#project-caption');
  projectCaption.textContent='— '+projectName;
  projectCaption.title=projectName+(project.locked?' — '+t('Проект заблокирован'):project.encrypted?' — '+t('Проект защищен'):'');
  document.title='Nocturne Notes — '+projectName;
 }
 // Reconcile by note ID: preserve rows, focus and DOM identity across searches.
 // One delegated handler per event, not eight new closures per row per render.

 // Organization controls use the existing project store and editor save protocol.
 let selectedFolder=null,filters={tags:[],join:'and',created:'any',updated:'any',from:'',to:''};
 const isV3=()=>state?.formatVersion===3&&!state.locked;
 const L=(ru,en)=>settings.language==='ru'?ru:en;
 const resetFilters=()=>({tags:[],join:'and',created:'any',updated:'any',from:'',to:''});
 const filterActive=()=>filters.tags.length>0||filters.created!=='any'||filters.updated!=='any';
 function matchesFilter(n){
  if(filters.tags.length&&!(filters.join==='or'?filters.tags.some(id=>n.tags?.includes(id)):filters.tags.every(id=>n.tags?.includes(id))))return false;
  function matchesDate(value,mode){
   if(mode==='any')return true;if(value==null)return false;
   const lo=new Date();lo.setHours(0,0,0,0);const hi=new Date(lo);hi.setDate(hi.getDate()+1);
   if(mode==='yesterday'){lo.setDate(lo.getDate()-1);hi.setDate(hi.getDate()-1);}
   else if(mode==='7'||mode==='30')lo.setDate(lo.getDate()-Number(mode)+1);
   else if(mode==='custom'){
    if(filters.from){const [y,m,d]=filters.from.split('-').map(Number);lo.setFullYear(y,m-1,d);}else lo.setTime(-8640000000000000);
    if(filters.to){const [y,m,d]=filters.to.split('-').map(Number);hi.setFullYear(y,m-1,d);hi.setDate(hi.getDate()+1);}else hi.setTime(8640000000000000);
   }
   return value>=lo.getTime()&&value<hi.getTime();
  }
  return matchesDate(n.createdAt,filters.created)&&matchesDate(n.updatedAt,filters.updated);
 }
 let titleCollator=null,titleCollatorLocale=null;
 function sortV3(){
  if(!isV3())return;
  const ranks=new Map(state.folders.map((f,i)=>[f.id,i])),last=ranks.size,dir=state.sortDirection==='desc'?-1:1;
  if(state.sortMode==='title'&&(!titleCollator||titleCollatorLocale!==settings.language)){titleCollatorLocale=settings.language;titleCollator=new Intl.Collator(titleCollatorLocale,{numeric:true,sensitivity:'base'});}
  state.notes.sort((a,b)=>{
   if(a.pinned!==b.pinned)return a.pinned?-1:1;if(a.pinned)return a.pinOrder-b.pinOrder;
   const group=(ranks.get(a.folderId)??last)-(ranks.get(b.folderId)??last);if(group)return group;
   let value=0;
   if(state.sortMode==='title')value=titleCollator.compare(displayNoteName(a.title),displayNoteName(b.title));
   else if(['created','updated'].includes(state.sortMode)){const k=state.sortMode+'At';if(a[k]==null&&b[k]!=null)return 1;if(b[k]==null&&a[k]!=null)return -1;if(a[k]!=null&&b[k]!=null)value=a[k]-b[k];}
   return value*dir||a.sortOrder-b.sortOrder||a.id.localeCompare(b.id);
  });
 }
 function refreshV3(next){
  if(!next?.notes)return;
  if(next.activeId!==state.activeId){syncProject(next,true);return;}
  const prior=new Map(state.notes.map(n=>[n.id,n]));
  Object.assign(state,next,{notes:next.notes.map(n=>Object.assign(prior.get(n.id)||{},n))});
  if(selectedFolder&&!state.folders.some(f=>f.id===selectedFolder))selectedFolder=null;
  filters.tags=filters.tags.filter(id=>state.tags.some(t=>t.id===id));
  if(searchOpen)refreshSearchMatches();else renderList();
 }
 function taskV3(fn){return runProjectTask(async()=>{if(!isV3()||!await flush())return;const next=await fn();if(next?.notes)refreshV3(next);});}
 function buttonV3(host,label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',fn);host.appendChild(b);return b;}
 function dialogV3(title,build,confirm='Сохранить'){
  const promise=dialogBox({title,confirm,optionsHtml:'<div class="v3-options"></div>'});const get=build(refs.dialogOptions.firstElementChild);return promise.then(ok=>ok?get():null);
 }
 let dynamicSelectId=0;
 function setGlassSelect(input,value){
  const root=input.closest('.glass-select'),option=[...root.querySelectorAll('[data-select-option]')].find(el=>el.dataset.value===String(value));
  if(!option)return;input.value=option.dataset.value;root.querySelector('.selected-label').textContent=option.textContent;
  root.querySelectorAll('[data-select-option]').forEach(el=>el.setAttribute('aria-selected',String(el===option)));
 }
 function showGlassOptions(list){
  list.querySelector('.glass-select-pages')?.remove();
  const options=[...list.querySelectorAll('[data-select-option]')];
  for(const option of options)option.hidden=false;
  const windowBottom=refs.win.getBoundingClientRect().bottom;
  const available=windowBottom-list.getBoundingClientRect().top-8;
  if(list.getBoundingClientRect().height<=available||options.length<2)return;

  const styles=getComputedStyle(list);
  const padding=parseFloat(styles.paddingTop)+parseFloat(styles.paddingBottom);
  const optionHeight=Math.max(...options.map(option=>option.getBoundingClientRect().height+2));
  const pageSize=Math.max(1,Math.floor((available-padding-34)/optionHeight));
  const pageCount=Math.ceil(options.length/pageSize);
  let page=Math.max(0,Math.floor(options.findIndex(option=>option.getAttribute('aria-selected')==='true')/pageSize));
  const pager=document.createElement('div');pager.className='glass-select-pages';
  const previous=buttonV3(pager,'‹',()=>show(page-1));
  previous.setAttribute('aria-label',L('Предыдущая страница','Previous page'));
  const status=document.createElement('span');status.setAttribute('aria-live','polite');pager.appendChild(status);
  const next=buttonV3(pager,'›',()=>show(page+1));
  next.setAttribute('aria-label',L('Следующая страница','Next page'));
  function show(index){
   if(index<0||index>=pageCount)return;
   page=index;
   options.forEach((option,i)=>option.hidden=Math.floor(i/pageSize)!==page);
   status.textContent=(page+1)+' / '+pageCount;
   previous.disabled=page===0;next.disabled=page===pageCount-1;
  }
  list.appendChild(pager);
  show(page);
 }
 function closeGlassOptions(restoreFocus=false){
  const list=refs.dialogOptions.querySelector('.glass-select-list:not([hidden])');
  if(!list)return false;
  list.hidden=true;
  const trigger=list.previousElementSibling;
  trigger.setAttribute('aria-expanded','false');
  if(restoreFocus)trigger.focus();
  return true;
 }
 function selectV3(host,label,choices,value){
  const row=document.createElement('div');row.className='v3-setting';const caption=document.createElement('span');caption.textContent=label;row.appendChild(caption);
  const id='v3-select-'+(++dynamicSelectId),root=document.createElement('div');root.className='glass-select';root.dataset.select=id;
  const trigger=buttonV3(root,'',()=>{});trigger.className='glass-select-trigger';trigger.dataset.selectTrigger=id;trigger.setAttribute('aria-label',label);trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
  trigger.innerHTML='<span class="selected-label"></span><svg><use href="#i-chevron-down"/></svg>';
  const list=document.createElement('div');list.className='glass-select-list';list.hidden=true;list.setAttribute('role','listbox');list.setAttribute('aria-label',label);
  for(const [v,name] of choices){const option=document.createElement('button');option.type='button';option.dataset.selectOption=id;option.dataset.value=String(v);option.setAttribute('role','option');option.textContent=name;list.appendChild(option);}
  const input=document.createElement('input');input.type='hidden';input.id=id;root.append(list,input);row.appendChild(root);host.appendChild(row);setGlassSelect(input,value);return input;
 }
 function chipList(host,tags,selected,change,{limit=Infinity,removable=false}={}){
  const list=document.createElement('div');list.className='v3-chip-list';host.appendChild(list);
  const draw=items=>{
   list.replaceChildren();for(const tag of items){
    const chip=document.createElement('span');chip.className='v3-chip';chip.dataset.selected=String(selected.has(tag.id));list.appendChild(chip);
    const toggle=buttonV3(chip,tag.name,()=>{if(selected.has(tag.id))selected.delete(tag.id);else if(selected.size<limit)selected.add(tag.id);else{toast(L('Не больше 20 тегов на заметку','Maximum 20 tags per note'));return;}change();});
    const label=document.createElement('span');label.className='v3-chip-label';label.textContent=tag.name;toggle.replaceChildren(label);
    toggle.setAttribute('aria-pressed',String(selected.has(tag.id)));toggle.title=tag.name;
    if(removable&&selected.has(tag.id)){const x=buttonV3(chip,'×',()=>{selected.delete(tag.id);change();});x.className='v3-chip-remove';x.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';x.title=L('Снять тег с заметки','Remove tag from note');x.setAttribute('aria-label',x.title+': '+tag.name);}
   }
  };
  draw(tags);return draw;
 }
 async function folderAction(action,id){
  const f=state.folders.find(x=>x.id===id);
  if(action==='new'||action==='rename'){
   const name=await dialogBox({title:action==='new'?L('Новая папка','New folder'):L('Переименовать папку','Rename folder'),input:f?.name||'',confirm:'Сохранить'});
   if(name?.trim())return action==='new'?api.createFolder(name):api.renameFolder(id,name);
  }else if(action==='delete'&&await dialogBox({title:L('Удалить папку?','Delete folder?'),message:L('Заметки из папки переместятся в корзину.','Notes in the folder will move to trash.'),confirm:'Удалить'}))return api.deleteFolder(id);
 }
 function folderMenu(id,x,y){
  if(!isV3()||projectOperation)return;closeMenus();
  const menu=$('#v3-menu');menu.replaceChildren();menu.style.removeProperty('max-height');menu.style.removeProperty('overflow-y');menu.hidden=false;
  const add=(label,icon,fn,danger=false)=>{const b=buttonV3(menu,'',()=>{menu.hidden=true;void taskV3(fn);});b.innerHTML='<svg><use href="#'+icon+'"/></svg><span></span>';b.querySelector('span').textContent=label;if(danger)b.classList.add('danger');return b;};
  if(!id){add(L('Новая заметка','New note'),'i-file-plus',()=>createNoteTask());add(L('Новая папка','New folder'),'i-folder',()=>folderAction('new'));}
  if(id){
   add(L('Новая заметка в папке','New note in folder'),'i-file-plus',()=>createNoteTask(id));
   add(L('Переименовать','Rename'),'i-rename',()=>folderAction('rename',id));
   for(const [delta,label,icon] of [[-1,L('Выше','Move up'),'i-chevron-left'],[1,L('Ниже','Move down'),'i-chevron-right']])add(label,icon,()=>{const ids=state.folders.map(f=>f.id),i=ids.indexOf(id),j=i+delta;if(j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];return api.reorderFolders(ids);});
   add(t('Удалить'),'i-trash',()=>folderAction('delete',id),true);
  }
  const b=refs.win.getBoundingClientRect();menu.style.left=Math.max(6,Math.min(x-b.left,b.width-menu.offsetWidth-6))+'px';menu.style.top=Math.max(6,Math.min(y-b.top,b.height-menu.offsetHeight-6))+'px';
 }
 function groupV3(filtered,rows,separator,fragment){
  const reveal=filterActive()||!!(searchOpen&&refs.searchQuery.value.trim());
  const groups=new Map(),folderCounts=new Map();
  if(settings.showFolderCounts){
   for(const note of state.notes)if(note.folderId)folderCounts.set(note.folderId,(folderCounts.get(note.folderId)||0)+1);
  }
  for(const note of filtered){
   const row=rows.get(note.id);
   row.draggable=!reveal&&(note.pinned||state.sortMode==='manual');
   if(note.pinned){fragment.appendChild(row.parentElement);continue;}
   const folderId=note.folderId||null;
   if(!groups.has(folderId))groups.set(folderId,[]);
   groups.get(folderId).push(row);
  }
  if(separator)fragment.appendChild(separator);
  const folders=new Map();
  for(const f of state.folders){
   const notes=groups.get(f.id)||[];
   if(!notes.length&&reveal)continue;
   const expanded=f.expanded||reveal;
   const b=document.createElement('button');b.type='button';b.className='v3-folder';b.dataset.folderId=f.id;
   b.classList.toggle('selected',selectedFolder===f.id);
   b.innerHTML='<svg class="folder-chevron" aria-hidden="true"><use href="#i-chevron-'+(expanded?'down':'right')+'"/></svg><svg class="folder-icon" aria-hidden="true"><use href="#i-list-folder'+(expanded?'-open':'')+'"/></svg><span class="folder-name"></span>';
   b.querySelector('.folder-name').textContent=f.name;
   b.title=f.name;b.setAttribute('aria-expanded',String(expanded));
   if(settings.showFolderCounts){
    const count=folderCounts.get(f.id)||0,number=document.createElement('span');
    number.className='folder-count';number.textContent=String(count);number.setAttribute('aria-hidden','true');
    b.appendChild(number);b.setAttribute('aria-label',f.name+', '+L('заметок: ','notes: ')+count);
   }
   b.addEventListener('click',()=>{selectedFolder=f.id;if(reveal){renderList();return;}void taskV3(()=>api.setFolderExpanded(f.id,!f.expanded));});
   b.addEventListener('contextmenu',e=>{e.preventDefault();folderMenu(f.id,e.clientX,e.clientY);});
   b.addEventListener('dragover',e=>e.preventDefault());b.addEventListener('drop',e=>{e.preventDefault();const id=e.dataTransfer.getData('text/plain');if(state.notes.some(n=>n.id===id&&!n.pinned))void taskV3(()=>api.moveNote(id,f.id));});
   fragment.appendChild(b);folders.set(f.id,b);
   if(expanded&&notes.length){
    const children=document.createElement('div');children.className='v3-folder-children';children.setAttribute('role','presentation');
    for(const row of notes)children.appendChild(row.parentElement);
    fragment.appendChild(children);
   }
  }
  const unfiled=groups.get(null)||[];
  if(folders.size&&(!reveal||unfiled.length)){const b=buttonV3(fragment,'',()=>{selectedFolder=null;renderList();});b.className='v3-root';b.title=L('Заметки вне папок','Notes outside folders');b.setAttribute('aria-label',b.title);b.addEventListener('contextmenu',e=>{e.preventDefault();folderMenu(null,e.clientX,e.clientY);});b.addEventListener('dragover',e=>e.preventDefault());b.addEventListener('drop',e=>{e.preventDefault();const id=e.dataTransfer.getData('text/plain');if(state.notes.some(n=>n.id===id&&!n.pinned))void taskV3(()=>api.moveNote(id,null));});}
  for(const row of unfiled)fragment.appendChild(row.parentElement);
  return folders;
 }
 function filterDialog(){return taskV3(async()=>{
  const value=await dialogV3(L('Фильтры','Filters'),host=>{
   const options=[['any',L('Любая','Any time')],['today',L('Сегодня','Today')],['yesterday',L('Вчера','Yesterday')],['7',L('7 дней','7 days')],['30',L('30 дней','30 days')],['custom',L('Период','Custom')]];
   const created=selectV3(host,L('Дата создания','Created'),options,filters.created),updated=selectV3(host,L('Дата изменения','Modified'),options,filters.updated);
   const from=document.createElement('input'),to=document.createElement('input');for(const [el,label,val] of [[from,L('От','From'),filters.from],[to,L('До','To'),filters.to]]){el.type='date';el.value=val;const row=document.createElement('label');row.className='v3-setting';row.append(label,el);host.appendChild(row);}
   const join=selectV3(host,L('Совпадение тегов','Match tags'),[['and',L('Все (И)','All (AND)')],['or',L('Любой (ИЛИ)','Any (OR)')]],filters.join),selected=new Set(filters.tags);
   const find=document.createElement('input');find.className='dialog-input';find.placeholder=L('Найти тег…','Find tag…');host.appendChild(find);
   const redraw=()=>draw(state.tags.filter(tag=>tag.name.toLocaleLowerCase().includes(find.value.toLocaleLowerCase())));
   const draw=chipList(host,state.tags,selected,redraw);find.addEventListener('input',redraw);
   const dates=()=>{const custom=created.value==='custom'||updated.value==='custom';from.parentElement.hidden=to.parentElement.hidden=!custom;};
   created.addEventListener('change',dates);updated.addEventListener('change',dates);dates();
   buttonV3(host,L('Сбросить','Reset'),()=>{setGlassSelect(created,'any');setGlassSelect(updated,'any');from.value=to.value='';setGlassSelect(join,'and');selected.clear();find.value='';dates();redraw();});
   return ()=>({created:created.value,updated:updated.value,from:from.value,to:to.value,join:join.value,tags:[...selected]});
  });
  if(value){if(value.from&&value.to&&value.from>value.to)throw Error(L('Неверный период','Invalid date range'));filters=value;if(searchOpen)refreshSearchMatches();else renderList();}
 });}
 function sortDialog(){return taskV3(async()=>{
  const value=await dialogV3(L('Сортировка','Sort'),host=>{const mode=selectV3(host,L('Режим','Mode'),[['manual',L('Вручную','Manual')],['title',L('По названию','By title')],['created',L('По дате создания','By creation date')],['updated',L('По дате изменения','By modification date')]],state.sortMode);const dir=selectV3(host,L('Направление','Direction'),[['asc',L('По возрастанию','Ascending')],['desc',L('По убыванию','Descending')]],state.sortDirection);return ()=>[mode.value,dir.value];});if(value)return api.setSort(...value);
 });}
 function tagsDialog(id){return taskV3(async()=>{
  const n=state.notes.find(n=>n.id===id);if(!n)return;
  const selected=new Set(n.tags||[]);
  const result=await dialogV3(L('Теги заметки','Note tags'),host=>{
   const inputRow=document.createElement('div');inputRow.className='v3-tag-input';host.appendChild(inputRow);
   const input=document.createElement('input');input.className='dialog-input';input.placeholder=L('Найти или создать через запятую…','Find or create comma-separated tags…');input.maxLength=440;inputRow.appendChild(input);
   const info=document.createElement('div');info.className='v3-inline-status';info.setAttribute('role','status');
   let working=false;
   const create=buttonV3(inputRow,L('Создать','Create'),async()=>{
    if(working||autoRequest)return;const names=input.value.split(',').map(s=>s.trim()).filter(Boolean);if(!names.length)return;
    if(names.length>20||names.some(s=>[...s].length>20)){info.textContent=L('Не более 20 тегов; каждый до 20 символов.','Up to 20 tags, 20 characters each.');return;}
    working=true;create.disabled=true;refs.dialogConfirm.disabled=true;
    try{
     const response=await api.createTags(names);if(response.project)refreshV3(response.project);
     if(!host.isConnected||refs.dialog.hidden||autoRequest)return;
     for(const tag of response.tags){if(selected.size>=20&&!selected.has(tag.id))break;selected.add(tag.id);}
     input.value='';draw();info.textContent=L('Теги добавлены. Можно создать еще.','Tags added. You can create more.');input.focus();
    }catch(e){if(host.isConnected)info.textContent=errorText(settings.language,e.message);}
    finally{working=false;create.disabled=false;refs.dialogConfirm.disabled=false;}
   });create.className='v3-action';
   const label=document.createElement('div');label.className='v3-chip-heading';host.appendChild(label);
   const selectedDraw=chipList(host,[],selected,()=>draw(),{limit:20,removable:true});
   const availableLabel=document.createElement('div');availableLabel.className='v3-chip-heading';availableLabel.textContent=L('Теги проекта','Project tags');host.appendChild(availableLabel);
   const availableDraw=chipList(host,[],selected,()=>draw(),{limit:20});
   const manage=document.createElement('div');manage.className='v3-tag-actions';manage.hidden=true;host.appendChild(manage);
   const manageButton=buttonV3(host,L('Управление тегами проекта','Manage project tags'),()=>{manage.hidden=!manage.hidden;manageButton.setAttribute('aria-expanded',String(!manage.hidden));if(!manage.hidden)drawManage();});
   manageButton.setAttribute('aria-expanded','false');host.appendChild(info);
   function draw(){
    label.textContent=L('Назначено: ','Assigned: ')+selected.size+'/20';
    selectedDraw(state.tags.filter(t=>selected.has(t.id)));
    const query=input.value.trim().toLocaleLowerCase();availableDraw(state.tags.filter(t=>!selected.has(t.id)&&t.name.toLocaleLowerCase().includes(query)));
   }
   function drawManage(){
    manage.replaceChildren();if(!state.tags.length)return;
    const tag=selectV3(manage,L('Тег','Tag'),state.tags.map(t=>[t.id,t.name]),state.tags[0].id);
    const name=document.createElement('input');name.className='dialog-input';name.maxLength=40;name.value=state.tags[0].name;name.setAttribute('aria-label',L('Новое имя тега','New tag name'));manage.appendChild(name);
    tag.addEventListener('change',()=>{name.value=state.tags.find(t=>t.id===tag.value)?.name||'';remove.textContent=L('Удалить из проекта','Delete from project');remove.dataset.confirmed='';});
    const perform=async fn=>{if(working||autoRequest)return;working=true;refs.dialogConfirm.disabled=true;create.disabled=true;try{refreshV3(await fn());if(host.isConnected&&!refs.dialog.hidden){draw();drawManage();}}catch(e){if(host.isConnected)info.textContent=errorText(settings.language,e.message);}finally{working=false;refs.dialogConfirm.disabled=false;create.disabled=false;}};
    const rename=buttonV3(manage,L('Переименовать','Rename'),()=>void perform(()=>api.renameTag(tag.value,name.value.trim())));rename.className='v3-action';
    const remove=buttonV3(manage,L('Удалить из проекта','Delete from project'),()=>{if(remove.dataset.confirmed!==tag.value){remove.dataset.confirmed=tag.value;remove.textContent=L('Подтвердить удаление','Confirm deletion');info.textContent=L('Тег будет снят со всех заметок.','The tag will be removed from every note.');return;}const id=tag.value;void perform(async()=>{const next=await api.deleteTag(id);selected.delete(id);return next;});});remove.className='v3-action';
   }
   input.addEventListener('input',draw);input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();create.click();}});draw();
   return ()=>[...selected].filter(id=>state.tags.some(t=>t.id===id));
  });
  if(result&&!autoRequest)refreshV3(await api.setNoteTags(id,result));
 });}
 function moveFolderDialog(id){return taskV3(async()=>{
  const n=state.notes.find(n=>n.id===id);if(!n||n.pinned)return;
  const folder=await dialogV3(L('Переместить в папку','Move to folder'),host=>{const s=selectV3(host,L('Папка','Folder'),[['',L('Без папки','Root')],...state.folders.map(f=>[f.id,f.name])],n.folderId||'');return ()=>s.value;});if(folder!==null)return api.moveNote(id,folder||null);
 });}

 let autoRequest=null,autoRetry=null,importVisible=false;
 async function drainAutoLock(){
  if(!autoRequest||projectOperation||!refs.dialog.hidden||!state)return;
  if(state.locked){autoRequest=null;lockPending=false;updateProtectionUI();return;}
  lockPending=true;updateProtectionUI();projectOperation=true;
  try{
   if(!await flush())throw Error('Save failed');
   const result=await api.lockProject();syncProject(result.project);autoRequest=null;lockPending=false;lockFailed=false;clearTimeout(toastTimer);refs.toast.hidden=true;refs.toast.textContent='';
   if(result.autoToken)api.lockCompleted(result.autoToken);
  }catch(e){lockFailed=true;console.error('Automatic lock:',e.message);clearTimeout(autoRetry);autoRetry=setTimeout(()=>void drainAutoLock(),1500);}
  finally{projectOperation=false;updateProtectionUI();}
 }
 function receiveAutoLock(request){
  autoRequest=request;lockPending=true;lockFailed=false;closeMenus();refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;updateProtectionUI();
  if(!refs.dialog.hidden)resolveDialog(false);void drainAutoLock();
 }
 async function captureAction(){
  if(state?.locked){await protectionAction('unlock');if(state?.locked)return;}
  if(!api.isDesktop||!isV3())return;await taskV3(()=>api.captureOpen());
 }
 async function importAction(){
  if(!api.isDesktop||!isV3())return;
  await taskV3(async()=>{
   const title=L('Импорт','Import');
   const options=await dialogV3(title,host=>{
    const mode=selectV3(host,L('Источник','Source'),[['files',L('Файлы TXT и Word','TXT and Word files')],['folder',L('Каталог','Folder')]],'files');
    return ()=>({mode:mode.value,encoding:'auto',folderId:mode.value==='folder'?null:selectedFolder});
   },L('Выбрать','Choose'));
   if(!options||autoRequest)return;
   const panel=$('#v3-import-progress');
   try{
    const plan=await api.importTxt(options);if(!plan||autoRequest)return;
    const message=L('Файлов: ','Files: ')+plan.count+' · '+Math.ceil(plan.bytes/1024)+L(' КБ',' KB')+L('\nПропущено: ','\nSkipped: ')+plan.skipped;
    const ok=await dialogBox({title,message,hideCancel:!plan.count,confirm:plan.count?L('Импортировать','Import'):L('Закрыть','Close')});
    if(!ok||!plan.count||autoRequest)return;
    panel.hidden=false;importVisible=true;panel.querySelector('span').textContent=L('Импорт…','Importing…');
    const result=await api.commitImport(plan.token);if(!result||autoRequest)return;if(result.project)refreshV3(result.project);
    panel.hidden=true;
    await dialogBox({title,message:L('Импортировано: ','Imported: ')+result.imported+L('\nОшибок: ','\nFailed: ')+result.failed+L('\nПропущено: ','\nSkipped: ')+result.skipped+(result.unsupported?L('\nПропущено объектов Word: ','\nUnsupported Word objects skipped: ')+result.unsupported:'')+(result.cancelled?L('\nОтменено.','\nCancelled.'):'')+(result.error?'\n'+result.error:''),hideCancel:true,confirm:'Закрыть'});
   }finally{importVisible=false;panel.hidden=true;await api.cancelImport().catch(()=>{});}
  });
 }
 async function backupAction(manual){if(!api.isDesktop||!isV3()||projectOperation||!refs.dialog.hidden||autoRequest)return;await taskV3(async()=>{const result=await api.backupNow(manual);if(result&&manual)await dialogBox({title:L('Резервная копия','Backup'),message:result.file,hideCancel:true,confirm:'Закрыть'});});}
 async function updateAction(result=null){
  if(!api.isDesktop||projectOperation||!refs.dialog.hidden||autoRequest)return;
  try{
   result=result||await api.checkUpdate();
   if(!result||autoRequest)return;
   if(!result.available){toast(L('Новых версий нет','No new version'),{bottom:true});return;}
   let choice='download';
   const answer=await dialogV3(L('Доступно обновление','Update available'),host=>{
    const details=document.createElement('p');details.textContent=result.tag+'\n'+result.notes;details.style.whiteSpace='pre-wrap';host.append(details);
    buttonV3(host,L('Пропустить эту версию','Skip this version'),()=>{choice='skip';resolveDialog(true);});return ()=>choice;
   },L('Открыть страницу загрузки','Open download page'));
   if(answer==='skip')await api.skipUpdate(result.tag);else if(answer==='download')await api.openUpdate();
  }catch(e){report(e);}
 }
 function bindServices(){
  if(!api.isDesktop)return;
  api.onAutoLock(receiveAutoLock);
  api.onCaptureUnlock(()=>void captureAction());
  api.onProjectChanged(next=>{
   if(!isV3()||autoRequest||state.projectId!==next.projectId||state.path!==next.path||next.revision<state.revision)return;
   const prior=readNote(),updated=next.notes.find(n=>n.id===state.activeId);
   if(prior&&updated&&noteStatus(prior.id)!=='saved'&&prior.editGeneration===updated.editGeneration){
    updated.title=prior.title;updated.html=prior.html;updated.updatedAt=prior.updatedAt;
   }
   refreshV3(next);
  });
  api.onBackupDue(()=>void backupAction(false));
  api.onUpdateAvailable(result=>{if(!state?.locked)void updateAction(result);});
  api.onImportProgress(d=>{if(importVisible){$('#v3-import-progress span').textContent=L('Импорт: ','Import: ')+d.processed+'/'+d.total+L(' · ошибок: ',' · failed: ')+d.failed;}});
 }

 function installV3(){
  const toolsButton=document.createElement('button');toolsButton.id='v3-tools-toggle';toolsButton.type='button';toolsButton.className='glass-round';toolsButton.hidden=true;toolsButton.title=L('Инструменты','Tools');toolsButton.setAttribute('aria-label',toolsButton.title);toolsButton.setAttribute('aria-haspopup','menu');toolsButton.setAttribute('aria-expanded','false');toolsButton.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 6h2m4 0h10M4 12h10m4 0h2M4 18h4m4 0h8"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></svg>';toolsButton.dataset.i18nTitleRu='Инструменты';toolsButton.dataset.i18nTitleEn='Tools';refs.searchToggle.after(toolsButton);
  const toolsMenu=document.createElement('div');toolsMenu.id='v3-tools-menu';toolsMenu.className='glass-menu v3-tools-menu';toolsMenu.hidden=true;toolsMenu.setAttribute('role','menu');refs.win.appendChild(toolsMenu);
  const toolItems=[['filter','Фильтры','Filters','M3 5h18L14 13v6l-4 2v-8Z',filterDialog],['sort','Сортировка','Sort','M5 5v14m-3-3 3 3 3-3M11 6h10M11 12h7M11 18h4',sortDialog],['tags','Теги','Tags','M3 4h9l9 9-8 8-10-10Z M7 8h.1',()=>tagsDialog(state.activeId)]];
  for(const [id,ru,en,path,action] of toolItems){const item=document.createElement('button');item.type='button';item.dataset.v3Tool=id;item.dataset.i18nRu=ru;item.dataset.i18nEn=en;item.setAttribute('role','menuitem');item.innerHTML='<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg><span data-i18n-label></span>';item.querySelector('span').textContent=L(ru,en);item.addEventListener('click',()=>{closeMenus();void action();});toolsMenu.appendChild(item);}
  toolsButton.addEventListener('click',e=>{e.stopPropagation();if(!toolsMenu.hidden){closeMenus();return;}closeMenus();toolsMenu.hidden=false;toolsButton.setAttribute('aria-expanded','true');const root=refs.win.getBoundingClientRect(),button=toolsButton.getBoundingClientRect();toolsMenu.style.left=Math.max(6,Math.min(button.left-root.left,root.width-toolsMenu.offsetWidth-6))+'px';toolsMenu.style.top=Math.max(6,button.top-root.top-toolsMenu.offsetHeight-8)+'px';});
  const status=document.createElement('div');status.id='v3-filter-status';status.className='v3-filter-status';status.hidden=true;
  const statusLine=document.createElement('div'),label=document.createElement('span'),hint=document.createElement('p');
  label.className='v3-filter-label';label.setAttribute('role','status');statusLine.appendChild(label);
  buttonV3(statusLine,L('Сбросить','Reset'),()=>{filters=resetFilters();if(searchOpen)refreshSearchMatches();else renderList();});
  hint.className='v3-filter-hint';hint.setAttribute('role','status');status.append(statusLine,hint);refs.list.before(status);
  const menu=document.createElement('div');menu.id='v3-menu';menu.className='glass-menu';menu.hidden=true;refs.win.appendChild(menu);
  refs.list.addEventListener('contextmenu',e=>{if(isV3()&&e.target===refs.list){e.preventDefault();folderMenu(null,e.clientX,e.clientY);}});
  for(const [key,ru,en] of [['v3-tags','Теги заметки','Note tags'],['v3-move','Переместить в папку','Move to folder']]){
   const b=document.createElement('button');b.type='button';b.dataset.noteAction=key;b.innerHTML=(key==='v3-tags'?'<svg viewBox="0 0 24 24"><path d="M3 4h9l9 9-8 8-10-10Z M7 8h.1"/></svg>':'<svg><use href="#i-folder"/></svg>')+'<span></span>';b.querySelector('span').textContent=L(ru,en);refs.context.appendChild(b);
  }
  const b=document.createElement('button');b.type='button';b.id='add-folder';b.className='glass-round';b.innerHTML='<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3z"/></svg>';b.dataset.i18nTitleRu='Новая папка';b.dataset.i18nTitleEn='New folder';b.title=L('Новая папка','New folder');b.setAttribute('aria-label',b.title);b.addEventListener('click',()=>void taskV3(()=>folderAction('new')));refs.addNote.after(b);
  for(const [action,ru,en,icon] of [['v3-import','Импорт','Import','i-import']]){const item=document.createElement('button');item.type='button';item.dataset.action=action;item.dataset.i18nRu=ru;item.dataset.i18nEn=en;item.innerHTML='<svg><use href="#'+icon+'"/></svg><span data-i18n-label></span>';item.querySelector('span').textContent=L(ru,en);item.hidden=!api.isDesktop;refs.appMenu.querySelector('[data-action="settings"]').before(item);const exportItem=refs.appMenu.querySelector('[data-action="export"]');if(exportItem)item.after(exportItem);}
  const progress=document.createElement('div');progress.id='v3-import-progress';progress.hidden=true;progress.className='v3-import-progress';progress.append(document.createElement('span'));buttonV3(progress,L('Отмена','Cancel'),()=>void api.cancelImport());refs.win.append(progress);
  const counter=document.createElement('span');counter.id='v3-count';counter.className='v3-count';counter.hidden=true;refs.scroll.prepend(counter);
 }
 let countTimer=null,countLocale=null,countSegmenter=null,countGraphemes=null,countNoteId=null;
 function countV3(){
  const el=$('#v3-count');if(!el)return;
  clearTimeout(countTimer);
  if(!settings.wordCount||!isV3()||focusMode||lockPending){el.hidden=true;el.textContent='';countNoteId=null;return;}
  const id=state.activeId;if(countNoteId!==id){countNoteId=id;el.textContent='';}
  // Coalesce typing, list refreshes and structural changes into one count.
  countTimer=setTimeout(()=>{
   if(!settings.wordCount||!isV3()||focusMode||lockPending||state.activeId!==id){el.hidden=true;el.textContent='';return;}
   if(countLocale!==settings.language){countLocale=settings.language;countSegmenter=new Intl.Segmenter(countLocale,{granularity:'word'});countGraphemes=new Intl.Segmenter(countLocale,{granularity:'grapheme'});}
   const text=refs.editor.innerText||'';let words=0,characters=0;
   for(const part of countSegmenter.segment(text))if(part.isWordLike)words++;
   for(const part of countGraphemes.segment(text))if(!/^\s+$/u.test(part.segment))characters++;
   el.textContent=L('Слова: ','Words: ')+words+L(' · Знаки: ',' · Chars: ')+characters;
   el.hidden=false;
  },120);
 }
 function controlsV3(){
  const tools=$('#v3-tools-toggle');if(tools){tools.hidden=!isV3();tools.disabled=!!state?.locked||projectOperation;tools.title=L('Инструменты','Tools');tools.setAttribute('aria-label',tools.title);tools.classList.toggle('v3-filter-active',filters.tags.length>0||filters.created!=='any'||filters.updated!=='any');}
  $('#v3-table-toolbar')?.setAttribute('title',L('Таблица','Table'));$('#v3-checklist')?.setAttribute('title',L('Чек-лист','Checklist'));$('#v3-marker-button')?.setAttribute('title',L('Маркер','Highlighter'));
  const folder=$('#add-folder');if(folder){folder.hidden=!isV3();folder.title=L('Новая папка','New folder');folder.setAttribute('aria-label',folder.title);}
  for(const item of refs.appMenu.querySelectorAll('[data-ru]')){item.querySelector('span').textContent=L(item.dataset.ru,item.dataset.en);item.disabled=!!state?.locked&&!['v3-update','v3-capture'].includes(item.dataset.action);}
  const optimize=refs.appMenu.querySelector('[data-action="optimize"]');
  optimize.hidden=!api.optimizeProject;optimize.disabled=!state?.path||state.isDraft||state.locked||projectOperation;
  countV3();
 }

 function renderList(){
  if(!state){refs.list.replaceChildren();return;}
  sortV3();controlsV3();
  const focus=refs.list.contains(document.activeElement)?document.activeElement:null;
  const fragment=document.createDocumentFragment();
  const query=searchOpen?refs.searchQuery.value.trim():'';
  const filtered=visibleNotes(query);
  const previous=new Map([...refs.list.querySelectorAll('.note-row')].map(el=>[el.dataset.id,el]));
  const rows=new Map();
  if((query||isV3()&&filterActive())&&!filtered.length){
   const empty=document.createElement('div');empty.className='search-empty';
   empty.textContent=!query&&filterActive()?L('Нет заметок по фильтру','No notes match the filter'):t('Ничего не найдено');
   fragment.appendChild(empty);
  }
  let separator=null;
  if(filtered.some(n=>n.pinned)&&filtered.some(n=>!n.pinned)){
   separator=refs.list.querySelector('.pinned-divider')||document.createElement('div');
   separator.className='pinned-divider';separator.setAttribute('role','presentation');separator.setAttribute('aria-hidden','true');
  }
  for(const n of filtered){
   let row=previous.get(n.id);
   if(!row){
    const wrap=document.createElement('div');wrap.className='note-entry';wrap.setAttribute('role','presentation');
    row=document.createElement('button');row.type='button';row.className='note-row';row.dataset.id=n.id;row.setAttribute('role','option');
    const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');glyph.classList.add('note-document-icon');glyph.setAttribute('viewBox','0 0 24 24');glyph.setAttribute('aria-hidden','true');glyph.innerHTML='<use href="#i-note"/>';
    const label=document.createElement('span');label.className='note-row-label';
    row.append(glyph,label);
    const more=document.createElement('button');more.type='button';more.className='note-more';
    more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-controls','note-menu');more.setAttribute('aria-expanded','false');
    more.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-more"/></svg>';
    wrap.append(row,more);
   }
   const active=n.id===state.activeId,name=displayNoteName(n.title),label=row.querySelector('.note-row-label');
   if(row.title!==name)row.title=name;
   if(label.textContent!==name)label.textContent=name;
   row.querySelector('.note-document-icon use').setAttribute('href',n.readOnly?'#i-note-lock':'#i-note');
   const description=[n.readOnly?t('Только чтение'):'',n.attachmentCount?L('Есть вложения','Has attachments'):''].filter(Boolean).join(' · ');
   if(description)row.setAttribute('aria-description',description);else row.removeAttribute('aria-description');
   const attachment=row.querySelector('.note-attachment');
   if(n.attachmentCount&&!attachment)row.insertAdjacentHTML('beforeend','<span class="note-attachment"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-paperclip"/></svg></span>');
   else if(!n.attachmentCount)attachment?.remove();
   row.parentElement.querySelector('.note-more').setAttribute('aria-label',L('Меню заметки','Note menu')+' · '+name);
   row.classList.toggle('active',active);row.classList.toggle('pinned',!!n.pinned);
   row.setAttribute('aria-selected',String(active));row.draggable=!n.pinned;
   const badge=row.querySelector('.note-bookmark');
   if(n.pinned){
    if(!badge){
     const icon=document.createElement('span');icon.className='note-bookmark';icon.setAttribute('role','img');
     icon.innerHTML=bookmarkIcon;label.after(icon);
    }
    row.querySelector('.note-bookmark').setAttribute('aria-label',t('Закрепленная заметка'));
   }else badge?.remove();
   updateRowIndicator(row,active);
   rows.set(n.id,row);
  }
  let folders;
  if(isV3())folders=groupV3(filtered,rows,separator,fragment);
  else for(const n of filtered){
   if(separator&&!n.pinned){fragment.appendChild(separator);separator=null;}
   fragment.appendChild(rows.get(n.id).parentElement);
  }
  refs.list.replaceChildren(fragment);
  const focusTarget=focus?.isConnected?focus:folders?.get(focus?.dataset.folderId);
  focusTarget?.focus({preventScroll:true});
  const status=$('#v3-filter-status');
  if(status){
   status.hidden=!isV3()||!filterActive();
   if(!status.hidden){
    status.querySelector('.v3-filter-label').textContent=L('Фильтр включён','Filter active');
    status.querySelector('button').textContent=L('Сбросить','Reset');
    const hint=status.querySelector('.v3-filter-hint');
    hint.hidden=filtered.length===0||matchesFilter(readNote()||{});
    hint.textContent=hint.hidden?'':L('Открытая заметка вне фильтра','Open note is outside the filter');
   }
  }
 }
 function bindNoteList(){
  let scrollFade;
  refs.list.addEventListener('scroll',()=>{
   refs.list.classList.add('is-scrolling');
   clearTimeout(scrollFade);
   scrollFade=setTimeout(()=>refs.list.classList.remove('is-scrolling'),1000);
  },{passive:true});
  const rowFor=e=>e.target.closest('.note-entry')?.querySelector('.note-row');
  let dragged=null;
  const resetDrag=()=>{dragged=null;refs.list.querySelectorAll('.dragging,.drag-target').forEach(el=>el.classList.remove('dragging','drag-target'));};
  refs.list.addEventListener('click',e=>{const row=rowFor(e);if(!row||projectOperation||!refs.dialog.hidden)return;
   const more=e.target.closest('.note-more');
   if(more){
    if(!refs.context.hidden&&activeContextAnchor===more){closeMenus();return;}
    const bounds=more.getBoundingClientRect();openContext(row.dataset.id,bounds.left,bounds.bottom,true,more);return;
   }
   void runProjectTask(async()=>{
   const id=row.dataset.id;await switchNote(id);
   if(searchOpen&&state.activeId===id){refreshSearchMatches({preferNoteId:id});await showCurrentSearchHit(true,true);}
  });});
  refs.list.addEventListener('dblclick',e=>{const row=rowFor(e);if(row&&!e.target.closest('.note-more'))void renameNote(row.dataset.id);});
  refs.list.addEventListener('contextmenu',e=>{const row=rowFor(e);if(!row)return;e.preventDefault();if(!projectOperation&&refs.dialog.hidden)openContext(row.dataset.id,e.clientX,e.clientY);});
  refs.list.addEventListener('keydown',e=>{
   const row=rowFor(e);if(!row||projectOperation||!refs.dialog.hidden)return;
   if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
    e.preventDefault();const anchor=e.target.closest('.note-more')||row,rect=anchor.getBoundingClientRect();openContext(row.dataset.id,rect.left+12,rect.bottom,true,anchor);
   }
  });
  refs.list.addEventListener('dragstart',e=>{const row=rowFor(e);if(!row||!row.draggable||projectOperation||!e.dataTransfer){e.preventDefault();return;}dragged=row.dataset.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragged);row.classList.add('dragging');});
  refs.list.addEventListener('dragend',resetDrag);
  refs.list.addEventListener('dragover',e=>{const row=rowFor(e);if(!row||!dragged||projectOperation||!state)return;
   const a=state.notes.findIndex(n=>n.id===dragged),b=state.notes.findIndex(n=>n.id===row.dataset.id);
   if(canMove(a,b)){e.preventDefault();row.classList.add('drag-target');}
  });
  refs.list.addEventListener('dragleave',e=>{const row=rowFor(e);if(row&&!row.contains(e.relatedTarget))row.classList.remove('drag-target');});
  refs.list.addEventListener('drop',e=>{const row=rowFor(e);if(!row||!dragged)return;e.preventDefault();const id=dragged;resetDrag();void moveNote(id,row.dataset.id);});
 }
 function renderNote(){
  closeAttachmentPanel();closeEditorContext();
  const n=readNote();cachedPayload=null;busy=true;refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;
  preservedRange=null;
  if(n){setEditorTitle(n.title);refs.editor.innerHTML=sanitizeHTML(n.html);decorateMarkers();refs.scroll.scrollTop=scrollOffsets.get(n.id)||0;}
  else{setEditorTitle('Без названия');refs.editor.innerHTML=state?.locked?'':'<p></p>'}
  busy=false;countV3();
  if(n&&history)history.resetCurrent(n.id,editSnapshot());updateHistoryButtons();updateProtectionUI();
 }
 async function selectNote(id){return runProjectTask(()=>switchNote(id));}
 async function switchNote(id){
  if(!state||id===state.activeId||!state.notes.some(n=>n.id===id))return;
  if(isV3())selectedFolder=state.notes.find(n=>n.id===id).folderId||null;
  const old=state.activeId;scrollOffsets.set(old,refs.scroll.scrollTop);
  if(!await flush())return;
  await api.selectNote(id);state.activeId=id;renderNote();
  if(searchOpen){refreshSearchMatches();return;}
  if(isV3()&&state.sortMode==='manual'&&!state.folders.length&&!filterActive()){
   const from=refs.list.querySelector('.note-row.active'),to=refs.list.querySelector('.note-row[data-id="'+CSS.escape(id)+'"]');
   if(from&&to){
    from.classList.remove('active');from.setAttribute('aria-selected','false');updateRowIndicator(from,false);
    to.classList.add('active');to.setAttribute('aria-selected','true');updateRowIndicator(to,true);
    return;
   }
  }
  renderList();
 }
 async function createNote(){return runProjectTask(()=>createNoteTask());}
 async function createNoteTask(folderId=null){
  if(state?.locked)return;
  if(searchOpen)closeSearch();
  if(!await flush())return;
  try{
   const newNote=await api.createNote(isV3()?folderId:null);
   selectedFolder=newNote.folderId||null;
   state.notes.push(newNote);state.activeId=newNote.id;renderList();renderNote();
   if(settings.showNoteTitle){refs.title.focus();refs.title.select();}
   else{
    refs.editor.focus({preventScroll:true});
    const range=document.createRange();range.selectNodeContents(refs.editor.firstElementChild||refs.editor);range.collapse(true);
    const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
   }
  }catch(e){report(e);}
 }
 function updateProtectionUI(){
  const locked=!!state?.locked;
  const concealed=locked||lockPending;
  if(concealed)closeAttachmentPanel();
  syncAttachmentButton();
  refs.menuToggle.disabled=lockPending;
  refs.title.disabled=locked;refs.title.readOnly=!!editorFrozen();refs.editor.contentEditable=editorFrozen()?'false':'true';
  refs.editor.setAttribute('aria-readonly',String(!!editorFrozen()));
  refs.editor.tabIndex=!concealed&&noteReadOnly()?0:-1;
  if(!noteReadOnly()&&!concealed)refs.editor.removeAttribute('tabindex');
  if(editorFrozen()){refs.toolbar.hidden=true;preservedRange=null;closeEditorContext();}
  refs.title.hidden=concealed||!settings.showNoteTitle;lockedHeading.hidden=!concealed;
  if(concealed){const count=$('#v3-count');if(count){count.hidden=true;count.textContent='';}}
  lockedHeading.querySelector('span').textContent=concealed?t(locked?'Проект заблокирован':lockFailed?'Не удалось заблокировать проект':'Блокировка проекта'):'';
  refs.win.classList.toggle('privacy-pending',lockPending);
  refs.editor.removeAttribute('data-placeholder');
  const panic=$('#panic-lock');if(panic){
   // A plain project can enter the normal password-setup flow. Only the
   // temporary operation guard disables the action, not the protection state.
   panic.disabled=!state||projectOperation||lockPending;
   panic.title=t(locked?'Разблокировать проект · Ctrl+Shift+L':state?.encrypted?'Заблокировать проект · Ctrl+Shift+L':'Установить пароль · Ctrl+Shift+L');
   panic.setAttribute('aria-label',panic.title);
  }
  refs.addNote.disabled=locked;refs.saveShortcut.disabled=locked;refs.searchToggle.disabled=locked;const folderButton=$('#add-folder'),toolsButton=$('#v3-tools-toggle');if(folderButton)folderButton.disabled=concealed||projectOperation;if(toolsButton)toolsButton.disabled=concealed||projectOperation;
  for(const action of ['save','save-as','export','trash']){const row=refs.appMenu.querySelector('[data-action="'+action+'"]');if(row)row.disabled=locked;}
  refs.appMenu.querySelector('[data-action="optimize"]').disabled=concealed||!state?.path||state.isDraft||projectOperation;
 }
 async function runProjectTask(fn){
  if(projectOperation)return;
  // Capture the edit and selection before temporarily freezing the fields.
  commitHistory();projectOperation=true;updateProtectionUI();
  try{await fn();}catch(e){report(e);}
  finally{projectOperation=false;updateProtectionUI();if(autoRequest)void drainAutoLock();else void drainExternal();}
 }
 async function drainExternal(){
  if(autoRequest||!externalWaiting||projectOperation||!refs.dialog.hidden||!state)return;
  externalWaiting=false;await runProjectTask(async()=>{if(await flush())await completeOpen(await api.openExternal());});
 }
 async function completeOpen(result){
  if(!result)return false;
  if(!result.passwordRequired){syncProject(result);toast('Проект открыт');return true;}
  let error='';
  for(;;){
   const values=await passwordDialog('unlock',result.name,error);
   if(!values){await api.cancelUnlock(result.token);return false;}
   try{
    const p=await api.unlockProject({token:result.token,password:values.current});
    if(!p)return false;
    syncProject(p);toast('Проект открыт');return true;
   }catch(e){error=errorText(settings.language,e.message);}
   finally{values.current='';}
  }
 }
 async function newProject(){return runProjectTask(async()=>{if(!await flush())return;const p=await api.createProject();if(p){syncProject(p);toast('Создан новый проект');}});}
 async function openProject(){return runProjectTask(async()=>{if(await flush())await completeOpen(await api.openProject());});}
 async function openRecent(file){return runProjectTask(async()=>{if(await flush())await completeOpen(await api.openRecent(file));});}
 async function saveProject(){if(state?.locked)return;return runProjectTask(async()=>{if(!await flush())return;const info=await api.saveProject();if(info){if(info.notes)syncProject(info,true);toast(api.isDesktop?'Проект сохранен':'Черновик сохранен в браузере');}});}
 async function saveAs(){if(state?.locked)return;return runProjectTask(async()=>{if(!await flush())return;const p=await api.saveAsProject();if(p){if(p.notes)syncProject(p,true);toast(api.isDesktop?'Проект сохранен как .ns':'Скачана JSON-копия предпросмотра');}});}
 function optimizeProject(){
  if(!api.optimizeProject||state?.locked||state?.isDraft)return;
  return runProjectTask(async()=>{
   if(!await flush()||lockPending)return;
   closeAttachmentPanel();
   const progress=attachmentText(refs.win,'div',L('Оптимизация проекта…','Optimizing project…'),'v3-import-progress');
   progress.setAttribute('role','status');
   try{
    const result=await api.optimizeProject();
    if(lockPending||state?.locked)return;
    await api.saveProject();
    const success=L('Проект оптимизирован','Project optimized');
    toast(result.released>0?success+' · '+L('Освобождено','Space freed')+' '+attachmentSize(result.released):success);
   }finally{progress.remove();}
  });
 }
 async function exportNote(format){if(state?.locked)return;return runProjectTask(async()=>{
  if(!await flush())return;
  if(state.encrypted&&!await dialogBox({title:'Экспорт без шифрования',message:t('Экспортируемый файл не защищен паролем'),confirm:'Экспортировать'}))return;
  const filename=await api.exportNote(state.activeId,format,!!state.encrypted);
  if(filename)toast(t('Экспортировано: ')+format.toUpperCase());
 });}
 const privacyIcons={
  eye:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff:'<path d="M3 3l18 18M10 6.2A10 10 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3 3.5M6.3 7.6C3.5 9.6 2 12 2 12s3.5 6 10 6a10 10 0 0 0 4-.8"/>'
 };
 function privacyIcon(kind){return '<svg viewBox="0 0 24 24" aria-hidden="true">'+privacyIcons[kind]+'</svg>';}
 async function passwordDialog(kind,name='',error=''){
  const fields=kind==='unlock'||kind==='remove'?[['current','Пароль']]:kind==='change'?[['current','Текущий пароль'],['password','Новый пароль'],['repeat','Повторите пароль']]:[['password','Пароль'],['repeat','Повторите пароль']];
  const title={unlock:'Защищенный проект',protect:'Защитить проект',change:'Изменить пароль',remove:'Снять защиту'}[kind];
  const message=kind==='unlock'?name:kind==='remove'?t('Проект станет доступен без пароля'):t('Не менее 8 символов. При потере пароля доступ невозможен');
  const confirm={unlock:'Открыть',protect:'Защитить',change:'Сохранить',remove:'Снять защиту'}[kind];
  const markup='<div class="password-fields">'+fields.map(([key,label])=>'<label class="password-label" for="password-'+key+'">'+t(label)+'</label><div class="password-row"><input class="dialog-input" id="password-'+key+'" data-password="'+key+'" type="password" maxlength="1024" autocomplete="off" spellcheck="false" aria-label="'+t(label)+'"><button type="button" class="password-eye" data-password-eye="'+key+'" title="'+t('Показать пароль')+'" aria-label="'+t('Показать пароль')+'">'+privacyIcon('eye')+'</button></div>').join('')+'<div class="password-error" role="alert" hidden></div></div>';
  refs.dialog.classList.add('password-open');refs.dialog.dataset.passwordMode=kind;
  try{
   const result=dialogBox({title,message,confirm,optionsHtml:markup});
   if(error){const e=refs.dialogOptions.querySelector('.password-error');e.textContent=error;e.hidden=false;}
   requestAnimationFrame(()=>refs.dialogOptions.querySelector('[data-password]')?.focus());
   return await result;
  }finally{refs.dialogOptions.querySelectorAll('[data-password]').forEach(x=>x.value='');refs.dialogOptions.textContent='';refs.dialog.classList.remove('password-open');delete refs.dialog.dataset.passwordMode;}
 }
 // The titlebar button and shortcut use the existing three protection actions.
 // Unlock is always the existing password challenge, never a UI-only toggle.
 async function toggleProjectLock(){
  if(!api.isDesktop||!state||projectOperation||lockPending||!refs.dialog.hidden)return;
  closeMenus();
  if(state.locked)return protectionAction('unlock');
  if(!state.encrypted)return protectionAction('protect');
  return lockProjectNow();
 }
 // Conceal synchronously before the first async save. Do not clear the editor
 // until its latest changes are committed and the encrypted store is closed.
 async function lockProjectNow(){
  if(!api.isDesktop||!state?.encrypted||state.locked||projectOperation||!refs.dialog.hidden)return;
  closeMenus();refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;
  lockPending=true;lockFailed=false;updateProtectionUI();
  await runProjectTask(async()=>{
   try{
    for(;;){
     lockFailed=false;updateProtectionUI();
     try{
      if(await flush()){
       const result=await api.lockProject();
       syncProject(result.project);if(result.autoToken){autoRequest=null;api.lockCompleted(result.autoToken);}clearTimeout(toastTimer);refs.toast.hidden=true;refs.toast.textContent='';return;
      }
     }catch(error){console.error('Project lock failed:',error);}
     // A failed write must not discard edits or unexpectedly reveal the note.
     lockFailed=true;updateProtectionUI();
     if(!await dialogBox({title:'Не удалось заблокировать проект',message:t('Повторите блокировку или нажмите «Отмена», чтобы вернуться к проекту'),confirm:'Повторить блокировку'}))return;
    }
   }finally{lockPending=!!autoRequest;lockFailed=false;updateProtectionUI();}
  });
 }
 async function protectionAction(kind){
 if(kind==='lock')return lockProjectNow();
 return runProjectTask(async()=>{
  if(!await flush())return;
  if(kind==='unlock'){const boot=await api.bootstrap();await completeOpen(boot.pendingOpen);return;}
  let error='';
  for(;;){
   const values=await passwordDialog(kind,'',error);
   if(!values)return;
   try{
    const p=kind==='protect'?await api.protectProject(values.password):kind==='change'?await api.changePassword({current:values.current,password:values.password}):await api.removeProtection(values.current);
    syncProject(p);toast(kind==='remove'?'Защита снята':kind==='change'?'Пароль изменен':'Проект защищен');return;
   }catch(e){error=errorText(settings.language,e.message);}
   finally{for(const k of Object.keys(values))values[k]='';}
  }
 });}
 async function deleteNote(id){return runProjectTask(()=>deleteNoteTask(id));}
 async function deleteNoteTask(id){
  const note=state.notes.find(n=>n.id===id);if(!note||note.pinned)return;
  if(note.readOnly){toast('Заметка доступна только для чтения');return;}
  if(state.notes.length<2){toast('В проекте должна остаться хотя бы одна заметка');return;}
  const ok=await dialogBox({title:'Переместить в корзину?',message:settings.language==='en'?`“${displayNoteName(note.title)}” can be restored`:`«${displayNoteName(note.title)}» можно будет восстановить`,confirm:'В корзину'});
  if(!ok)return;if(!await flush())return;try{const project=await api.deleteNote(id);history?.drop(id);syncProject(project,true)}catch(e){report(e)}
 }
 async function renameNote(id){return runProjectTask(()=>renameNoteTask(id));}
 async function renameNoteTask(id){
  const n=state.notes.find(v=>v.id===id);if(!n)return;
  if(n.readOnly){toast('Заметка доступна только для чтения');return;}
  if(id===state.activeId&&settings.showNoteTitle){refs.title.focus();refs.title.select();return;}
  if(id===state.activeId&&!await flush())return;
  const title=await dialogBox({title:'Переименовать заметку',input:n.title,confirm:'Сохранить'});
  if(title===null)return;
  try{const updated=await api.updateNote({id,title:nameOrFallback(title),html:n.html,editGeneration:n.editGeneration});recordExternal(n,updated);Object.assign(n,updated);if(id===state.activeId)setEditorTitle(updated.title);if(searchOpen)refreshSearchMatches();else renderList()}catch(e){report(e)}
 }
 async function toggleNoteReadOnly(id){
  return runProjectTask(async()=>{
   const note=state?.notes.find(n=>n.id===id);
   if(!note||!isV3()||!await flush())return;
   const next=await api.setNoteReadOnly(id,!note.readOnly);
   history?.drop(id);window.nocturneSearch.invalidate(id);cachedPayload=null;
   refreshV3(next);updateHistoryButtons();if(searchOpen)refreshSearchMatches();
  });
 }
 async function moveNote(from,target,direction){return runProjectTask(()=>moveNoteTask(from,target,direction));}
 async function setNotePinned(id){
  return runProjectTask(async()=>{
   const n=state?.notes.find(n=>n.id===id);if(!n||!await flush())return;
   const next=await api.setNotePinned(id,!n.pinned);
   if(isV3()){refreshV3(next);return;}
   const byId=new Map(state.notes.map(n=>[n.id,n]));
   // Preserve editor/undo/scroll state; only the committed order and pin metadata change.
   state.notes=next.notes.map(n=>Object.assign(byId.get(n.id)||{},n,{pinned:!!n.pinned}));
   if(searchOpen)refreshSearchMatches();else renderList();
  });
 }
 function canMove(from,to){if(from<0||to<0||to>=state.notes.length||from===to)return false;const a=state.notes[from],b=state.notes[to];if(isV3())return !filterActive()&&!(searchOpen&&refs.searchQuery.value.trim())&&(a.pinned?!!b.pinned:!b.pinned&&state.sortMode==='manual'&&a.folderId===b.folderId);return !state.notes.slice(Math.min(from,to),Math.max(from,to)+1).some(n=>n.pinned);}
 async function moveNoteTask(from,target,direction){
  if(!from||!await flush())return;const ids=state.notes.map(n=>n.id),i=ids.indexOf(from),j=ids.indexOf(target);
  const to=typeof direction==='number'?i+direction:j;
  if(!canMove(i,to))return;
  ids.splice(i,1);ids.splice(to,0,from);
  // Do not publish uncommitted ordering in the UI.
  const byId=new Map(state.notes.map(n=>[n.id,n]));
  if(isV3()&&byId.get(from).pinned){refreshV3(await api.reorderPinned(ids.filter(id=>byId.get(id).pinned)));return;}
  await api.reorderNotes(ids);
  state.notes=ids.map(id=>byId.get(id));if(isV3()){const groups=new Map();for(const n of state.notes){if(n.pinned)continue;const key=n.folderId||'';n.sortOrder=groups.get(key)||0;groups.set(key,n.sortOrder+1);}}if(searchOpen)refreshSearchMatches();else renderList();
 }
 let activeContextAnchor=null;
 function closeMenus(){const v=$('#v3-menu'),marker=$('#v3-marker'),tools=$('#v3-tools-menu'),toggle=$('#v3-tools-toggle');if(v)v.hidden=true;if(marker)marker.hidden=true;if(tools)tools.hidden=true;if(toggle)toggle.setAttribute('aria-expanded','false');refs.appMenu.hidden=true;refs.submenu.hidden=true;refs.context.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;refs.menuToggle.setAttribute('aria-expanded','false');
  closeEditorContext();
  closeAttachmentMenu();
  if(activeContextAnchor?.classList.contains('note-more'))activeContextAnchor.setAttribute('aria-expanded','false');
  activeContextAnchor=null;
 }
 function toggleAppMenu(){if(lockPending)return;const wasOpen=!refs.appMenu.hidden;closeMenus();refs.appMenu.hidden=wasOpen;refs.menuToggle.setAttribute('aria-expanded',String(!wasOpen));}
 async function showSubmenu(type){
  refs.submenu.textContent='';
  const add=(label,click)=>{
   const b=document.createElement('button');
   b.type='button';
   b.title=label;
   const span=document.createElement('span');span.className='submenu-label';span.textContent=label;
   b.appendChild(span);
    b.addEventListener('click',()=>{closeMenus();void click()});
   refs.submenu.appendChild(b);
  };
  if(type==='protection'){
    if(state?.locked)add(t('Разблокировать'),()=>protectionAction('unlock'));
    else if(state?.encrypted){add(t('Заблокировать'),()=>protectionAction('lock'));add(t('Изменить пароль'),()=>protectionAction('change'));add(t('Удалить пароль'),()=>protectionAction('remove'));}
    else add(t('Установить пароль'),()=>protectionAction('protect'));
   }else if(type==='export'){
    add(t('Обычный текст (.txt)'),()=>exportNote('txt'));
   add('HTML (.html)',()=>exportNote('html'));
   add('Markdown (.md)',()=>exportNote('md'));
  }else{
   const files=await api.recentProjects();
   if(!files.length){
    const info=document.createElement('div');info.className='empty-recent';
    info.textContent=t('Нет');refs.submenu.appendChild(info);
   }
   files.forEach(item=>{
    const id=typeof item==='string'?item:item.id;
    const label=typeof item==='string'?item.split(/[\\/]/).pop():item.label;
    add(label,()=>openRecent(id));
   });
  }
  // Anchor beside the actual menu row, not an arbitrary hard-coded vertical offset.
  const anchor=refs.appMenu.querySelector('[data-action="'+type+'"]');
  const root=refs.win.getBoundingClientRect();
  const menu=refs.appMenu.getBoundingClientRect();
  const row=anchor.getBoundingClientRect();
  const left=Math.round(menu.right-root.left+6);
  let top=Math.round(row.top-root.top-4);
  const roomRight=Math.floor(root.right-(root.left+left)-12);
  refs.submenu.style.left=left+'px';
  refs.submenu.style.top=top+'px';
  refs.submenu.style.maxWidth=Math.max(104,Math.min(460,roomRight))+'px';
  refs.submenu.style.maxHeight=Math.max(120,Math.floor(root.bottom-row.top)-16)+'px';
  refs.submenu.hidden=false;
   if(type==='protection'){top=Math.max(6,Math.min(top,root.height-refs.submenu.offsetHeight-8));refs.submenu.style.top=top+'px';}
  }
  async function doAction(action){
   if(lockPending)return;
   if(state?.locked&&['save','save-as','export','trash'].includes(action))return;
   if(action==='recent'||action==='export'||action==='protection'){await showSubmenu(action);return}
  closeMenus();
  if(action==='v3-capture'){await captureAction();return;}
  if(action==='v3-import'){await importAction();return;}
  if(action==='v3-backup'){await backupAction(true);return;}
  if(action==='v3-update'){await updateAction();return;}
  if(action==='v3-folder'){await taskV3(()=>folderAction('new'));return;}
  if(action==='new-project')await newProject();if(action==='open-project')await openProject();
  if(action==='save')await saveProject();if(action==='save-as')await saveAs();
  if(action==='optimize')await optimizeProject();
  if(action==='trash')await trashDialog();if(action==='settings')await settingsDialog();if(action==='about'){
   refs.dialog.classList.add('about-open');
   try{await dialogBox({title:'Nocturne Notes',optionsHtml:'<div class="about-identity"><img class="about-logo" src="assets/nocturne-notes-logo.png" alt="Nocturne Notes"><div class="about-details"><div class="about-product">Nocturne Notes</div><div class="about-version">'+L('Версия','Version')+' '+appVersion+'</div><div class="v3-slogan">'+L('Дом для ваших мыслей','A home for your thoughts')+'</div></div></div>',hideCancel:true,confirm:L('Закрыть','Close')});}
   finally{refs.dialog.classList.remove('about-open');}
  }
 }
 function openContext(id,x,y,keyboard=false,anchor=null){closeMenus();activeContextId=id;
  const index=state.notes.findIndex(n=>n.id===id),note=state.notes[index];if(!note)return;
  const move=refs.context.querySelector('[data-note-action="v3-move"]'),tags=refs.context.querySelector('[data-note-action="v3-tags"]'),duplicate=refs.context.querySelector('[data-note-action="duplicate"]');
   for(const key of ['v3-tags','v3-move']){const b=refs.context.querySelector('[data-note-action="'+key+'"]');b.hidden=!isV3();b.disabled=key==='v3-move'&&!!note.pinned;b.querySelector('span').textContent=key==='v3-tags'?L('Теги заметки','Note tags'):L('Переместить в папку','Move to folder');}
   if(move)refs.context.insertBefore(move,refs.context.firstElementChild);if(tags&&duplicate)duplicate.after(tags);
  const pin=refs.context.querySelector('[data-note-action="pin-note"]');
  pin.querySelector('span').textContent=t(note.pinned?'Открепить':'Закрепить');
  refs.context.querySelector('[data-note-action="move-up"]').disabled=!canMove(index,index-1);
  refs.context.querySelector('[data-note-action="move-down"]').disabled=!canMove(index,index+1);
  refs.context.querySelector('[data-note-action="delete"]').disabled=!!(note.pinned||note.readOnly);
  refs.context.querySelector('[data-note-action="rename"]').disabled=!!note.readOnly;
  const mode=refs.context.querySelector('[data-note-action="read-only"]');
  mode.hidden=!api.setNoteReadOnly||!isV3();
  mode.querySelector('span').textContent=t(note.readOnly?'Изменение':'Только чтение');
  mode.querySelector('use').setAttribute('href',note.readOnly?'#i-rename':'#i-note-lock');
  const attachments=refs.context.querySelector('[data-note-action="attachments"]');
  pin.after(attachments);
  attachments.hidden=!api.listAttachments;attachments.querySelector('span').textContent=L('Вложения','Attachments');
  const bounds=refs.win.getBoundingClientRect();
  refs.context.style.maxWidth=Math.max(0,Math.floor(bounds.width)-12)+'px';
  refs.context.style.maxHeight=Math.max(0,Math.floor(bounds.height)-12)+'px';
  refs.context.hidden=false;
  activeContextAnchor=anchor;
  if(anchor?.classList.contains('note-more'))anchor.setAttribute('aria-expanded','true');
  refs.context.style.left=Math.max(6,Math.min(x-bounds.left,bounds.width-refs.context.offsetWidth-6))+'px';
  refs.context.style.top=Math.max(6,Math.min(y-bounds.top,bounds.height-refs.context.offsetHeight-6))+'px';
  if(keyboard)refs.context.querySelector('button:not([disabled]):not([hidden])')?.focus();
 }
 function openSearch(focusReplacement=false){
   if(state?.locked)return;
   if(focusMode)toggleFocus(false);
  if(refs.sidebar.classList.contains('collapsed'))toggleSidebar(false);
  if(!searchOpen){
   updateLocalNote();
   searchOpen=true;refs.searchPanel.hidden=false;refs.sidebar.classList.add('searching');
   refs.searchToggle.setAttribute('aria-expanded','true');
   syncSidebarWidth();
  }
  refreshSearchMatches();
  const field=focusReplacement?refs.searchReplacement:refs.searchQuery;
  field.focus();if(!focusReplacement)field.select();
 }
 function clearSearchHighlights(){
  if(typeof CSS!=='undefined'&&CSS.highlights){CSS.highlights.delete('nocturne-search-all');CSS.highlights.delete('nocturne-search-current');}
  refs.title.classList.remove('search-title-hit');
 }
 function closeSearch(){
  searchOpen=false;refs.searchPanel.hidden=true;refs.sidebar.classList.remove('searching');
  refs.searchToggle.setAttribute('aria-expanded','false');
  refs.searchQuery.value='';refs.searchReplacement.value='';
  searchHits={groups:[],length:0};searchCursor=-1;clearSearchHighlights();
  refs.searchNavigation.hidden=true;
  syncSidebarWidth();
  if(state?.sortMode!=='manual'||!flatSidebarMatches(''))renderList();
 }
 function searchResultNodes(){
  const q=refs.searchQuery.value.trim();if(!q||!state)return [];
  const ids=new Set(searchHits.groups.map(g=>g.noteId));
  return state.notes.filter(n=>ids.has(n.id));
 }
 function visibleNotes(query){
  const matched=query?new Set(searchHits.groups.map(group=>group.noteId)):null;
  return state.notes.filter(n=>(!matched||matched.has(n.id))&&
   (!isV3()||query&&searchScope==='project'||matchesFilter(n)||query&&searchScope==='note'&&n.id===state.activeId));
 }
 function flatSidebarMatches(query){
  if(!state||state.folders?.length)return false;
  const notes=visibleNotes(query),rows=refs.list.querySelectorAll('.note-row');
  return notes.length>0&&notes.length===rows.length&&notes.every((note,index)=>note.id===rows[index].dataset.id);
 }
 // Store offsets in compact per-note groups rather than one object per match.
 function getSearchHits(){
  const q=refs.searchQuery.value.trim(),groups=[];let length=0;
  if(!searchOpen||!q||!state)return {groups,length};
  const search=window.nocturneSearch,matches=search.matchQuery(q);
  const add=(noteId,kind,positions)=>{
   if(!positions.length)return;
   groups.push({noteId,kind,start:length,offsets:Uint32Array.from(positions)});
   length+=positions.length;
  };
  for(const n of state.notes){
   if(searchScope==='note'&&n.id!==state.activeId)continue;
   if(searchScope==='filtered'&&isV3()&&!matchesFilter(n))continue;
   add(n.id,'title',matches(n.title===''?displayNoteName(''):n.title||''));
   add(n.id,'body',search.bodyHits(n,matches));
  }
  return {groups,length};
 }
 function searchHitAt(index){
  if(index<0||index>=searchHits.length)return null;
  let lo=0,hi=searchHits.groups.length-1;
  while(lo<=hi){
   const mid=(lo+hi)>>>1,g=searchHits.groups[mid];
   if(index<g.start)hi=mid-1;
   else if(index>=g.start+g.offsets.length)lo=mid+1;
   else return {noteId:g.noteId,kind:g.kind,offset:g.offsets[index-g.start]};
  }
  return null;
 }
 function previousSearchIndex(hit){
  if(!hit)return -1;
  const g=searchHits.groups.find(g=>g.noteId===hit.noteId&&g.kind===hit.kind);
  if(!g)return -1;
  let lo=0,hi=g.offsets.length-1;
  while(lo<=hi){const mid=(lo+hi)>>>1,x=g.offsets[mid];if(x===hit.offset)return g.start+mid;if(x<hit.offset)lo=mid+1;else hi=mid-1;}
  return -1;
 }
 function updateSearchCounter(){
  const hasText=searchOpen&&!!refs.searchQuery.value.trim();
  refs.searchNavigation.hidden=!hasText;
  refs.searchCounter.textContent=`${searchHits.length?searchCursor+1:0} ${settings.language==='en'?'of':'из'} ${searchHits.length}`;
  refs.searchPrevious.disabled=refs.searchNext.disabled=!searchHits.length;
  refs.searchReplaceOne.disabled=refs.searchReplaceAll.disabled=!searchHits.length||searchScope==='note'&&noteReadOnly();
  refs.searchReplacement.readOnly=searchScope==='note'&&noteReadOnly();
 }
 function refreshSearchMatches({preferNoteId,preferredIndex,keepUnchangedList=false,queryEdit=false}={}){
  const old=searchHitAt(searchCursor);
  const previousNotes=keepUnchangedList?new Set(searchHits.groups.map(group=>group.noteId)):null;
  searchHits=getSearchHits();
  if(!searchHits.length)searchCursor=-1;
  else if(Number.isInteger(preferredIndex))searchCursor=Math.min(Math.max(preferredIndex,0),searchHits.length-1);
  else if(preferNoteId){const group=searchHits.groups.find(g=>g.noteId===preferNoteId);searchCursor=group?.start??0;}
  else{const idx=previousSearchIndex(old);searchCursor=idx>=0?idx:Math.min(Math.max(searchCursor,0),searchHits.length-1);}
  updateSearchCounter();
  const nextNotes=previousNotes?new Set(searchHits.groups.map(group=>group.noteId)):null;
  if(!nextNotes||nextNotes.size!==previousNotes.size||[...nextNotes].some(id=>!previousNotes.has(id))){
   if(!queryEdit||!flatSidebarMatches(refs.searchQuery.value.trim()))renderList();
  }
  paintSearchHits(false);
 }
 function paintSearchHits(scroll){
  clearSearchHighlights();
  if(!searchOpen||!refs.searchQuery.value.trim()||!state)return;
  const current=searchHitAt(searchCursor);
  const ranges=window.nocturneSearch.rangesFor(refs.editor,refs.searchQuery.value.trim(),current?.noteId===state.activeId&&current.kind==='body'?current.offset:null);
  if(typeof CSS!=='undefined'&&CSS.highlights&&typeof Highlight!=='undefined'){
   CSS.highlights.set('nocturne-search-all',new Highlight(...ranges.map(hit=>hit.range)));
   const chosen=current?.noteId===state.activeId&&current?.kind==='body'?ranges.find(hit=>hit.offset===current.offset):null;
   if(chosen)CSS.highlights.set('nocturne-search-current',new Highlight(chosen.range));
  }
  if(current?.noteId!==state.activeId)return;
  if(current.kind==='title'){
   refs.title.classList.add('search-title-hit');
   if(scroll){
    refs.title.focus({preventScroll:true});
    refs.title.setSelectionRange(current.offset,current.offset+refs.searchQuery.value.trim().length);
    refs.scroll.scrollTop=0;
   }
   return;
  }
  if(scroll){
   const match=ranges.find(hit=>hit.offset===current.offset);
   if(match){
    const box=match.range.getBoundingClientRect();const viewport=refs.scroll.getBoundingClientRect();
    if(box.top<viewport.top+16)refs.scroll.scrollTop+=box.top-viewport.top-28;
    else if(box.bottom>viewport.bottom-30)refs.scroll.scrollTop+=box.bottom-viewport.bottom+42;
    if(typeof CSS==='undefined'||!CSS.highlights||typeof Highlight==='undefined'){
     const sel=window.getSelection();sel.removeAllRanges();sel.addRange(match.range);
    }
   }
  }
 }
 async function showCurrentSearchHit(scroll=false,withinOperation=false){
  const chosen=searchHitAt(searchCursor);
  if(!chosen){paintSearchHits(false);return;}
  if(chosen.noteId!==state.activeId){await (withinOperation?switchNote(chosen.noteId):selectNote(chosen.noteId));}
  updateSearchCounter();paintSearchHits(scroll);
 }
 async function navigateSearch(direction){return runProjectTask(async()=>{
  refreshSearchMatches();if(!searchHits.length)return;
  searchCursor=(searchCursor+direction+searchHits.length)%searchHits.length;
  await showCurrentSearchHit(true,true);
 });}
 async function replaceSearchMatches(all){return runProjectTask(()=>replaceSearchMatchesTask(all));}
 async function replaceSearchMatchesTask(all){
  const query=refs.searchQuery.value.trim(),value=refs.searchReplacement.value;
  if(!query){refs.searchQuery.focus();return;}
  if(searchScope==='note'&&noteReadOnly()){toast('Заметка доступна только для чтения');return;}
  if(!await flush())return;
  refreshSearchMatches();
  if(!searchHits.length){toast('Совпадений нет');return;}
  const previousIndex=searchCursor;
  const targets=all?searchResultNodes():[state.notes.find(n=>n.id===searchHitAt(searchCursor).noteId)];
  let changed=0,skipped=0;const batch=[];
  for(const n of targets){
   if(!n)continue;
   const chosen=all?null:searchHitAt(searchCursor);
   if(n.readOnly){skipped+=all?searchHits.groups.filter(group=>group.noteId===n.id).reduce((count,group)=>count+group.offsets.length,0):1;continue;}
   const searchable=n.title===''?{...n,title:displayNoteName('')}:n;
   const updated=all?window.nocturneSearch.replaceInNote(searchable,query,value,true):window.nocturneSearch.replaceAt(searchable,query,value,chosen.kind,chosen.offset);
   if(!updated.count)continue;
   const html=sanitizeHTML(updated.html);
   if(updated.title.length>250||html.length>5_000_000){toast('Результат замены слишком длинный');return;}
   const title=updated.title===searchable.title?n.title:nameOrFallback(updated.title);
   batch.push({id:n.id,title,html,editGeneration:n.editGeneration});changed+=updated.count;
   if(!all)break;
  }
  if(batch.length){
   let saved;
   try{saved=await api.updateNotes(batch);}catch(e){report(e);return;}
   for(const row of saved){
    const n=state.notes.find(v=>v.id===row.id);
    recordExternal(n,row);Object.assign(n,row);window.nocturneSearch.invalidate(n.id);markStatus(n.id,'saved');
   }
  }
  renderNote();
  refreshSearchMatches({preferredIndex:all?0:previousIndex});
  if(!all)await showCurrentSearchHit(true,true);
  toast(skipped?t('Заменено: ')+changed+' · '+t('Пропущены совпадения в заметках только для чтения: ')+skipped:changed?t('Заменено: ')+changed:'Совпадений нет');
 }
 let sidebarSaved=false,sidebarRequest=0;
 function applySidebarCollapsed(collapsed){
  if(collapsed&&refs.searchPanel.contains(document.activeElement))refs.sidebarTab.focus({preventScroll:true});
  refs.sidebar.classList.toggle('collapsed',collapsed);
  refs.sidebarTab.title=t(collapsed?'Показать список заметок':'Скрыть список заметок');
  refs.sidebarTab.setAttribute('aria-label',refs.sidebarTab.title);
 }
 function toggleSidebar(force){const collapsed=typeof force==='boolean'?force:!refs.sidebar.classList.contains('collapsed'),request=++sidebarRequest;applySidebarCollapsed(collapsed);void api.setSidebarCollapsed(collapsed).then(()=>{sidebarSaved=collapsed;}).catch(e=>{if(request===sidebarRequest)applySidebarCollapsed(sidebarSaved);report(e);});}
 // Keep the active editing line above a real bottom gutter while typing.
 // Browser-native caret auto-scrolling only makes the caret barely visible and
 // does not respect the container's padding-bottom, causing the observed <5px gap.
 let caretInsetFrame=0;
 function caretLineRect(){
  const sel=window.getSelection();
  if(!sel||!sel.isCollapsed||!sel.rangeCount||!refs.editor.contains(sel.focusNode))return null;
  const rng=sel.getRangeAt(0),node=rng.startContainer,offset=rng.startOffset;
  if(node.nodeType===Node.TEXT_NODE&&node.length){
   const r=document.createRange();
   const end=Math.max(1,Math.min(node.length,offset));
   r.setStart(node,end-1);r.setEnd(node,end);
   const box=r.getBoundingClientRect();
   if(box.height>0)return box;
  }
  const element=node.nodeType===Node.ELEMENT_NODE?node:node.parentElement;
  const block=element?.closest?.('p,h1,h2,h3,h4,h5,li,blockquote,div');
  return block&&block!==refs.editor?block.getBoundingClientRect():null;
 }
 function keepCaretAboveBottom(){
  caretInsetFrame=0;
  if(document.activeElement!==refs.editor)return;
  const line=caretLineRect();if(!line)return;
  const frame=refs.scroll.getBoundingClientRect();
  const selection=window.getSelection();
  const focus=selection?.focusNode;
  const el=focus?.nodeType===Node.ELEMENT_NODE?focus:focus?.parentElement;
  const last=refs.editor.lastElementChild;
  const isLastBlock=!!last&&(last===el||last.contains(el));
  // If the user is entering the last line, finish the scroll to its actual
  // maximum: otherwise native caret scroll leaves 5-40px of scroll unused.
  if(isLastBlock&&line.bottom>frame.bottom-40){
   refs.scroll.scrollTop=refs.scroll.scrollHeight;
   return;
  }
  const desiredInset=parseFloat(getComputedStyle(refs.scroll).paddingBottom)+8;
  const overflow=line.bottom-(frame.bottom-desiredInset);
  if(overflow>0.5)refs.scroll.scrollTop+=overflow;
 }
 function scheduleCaretBottomInset(){
  if(!caretInsetFrame)caretInsetFrame=requestAnimationFrame(keepCaretAboveBottom);
 }
 function selectionInsideEditor(){const s=window.getSelection();if(!s||s.isCollapsed||s.rangeCount===0)return null;if(!refs.editor.contains(s.anchorNode)||!refs.editor.contains(s.focusNode))return null;return s.getRangeAt(0)}
 function adjustToolbar(){
  if(editorFrozen()){refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;return;}
  if(!settings.formatToolbarEnabled||searchOpen){refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;return;}
  const range=selectionInsideEditor();if(!range){refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;return}
  if(!formatPopoversReady){fillFormatPopovers();formatPopoversReady=true;}
  preservedRange=range.cloneRange();refs.toolbar.hidden=false;
  const selRect=range.getBoundingClientRect(),root=refs.win.getBoundingClientRect();
  const width=refs.toolbar.getBoundingClientRect().width||630;
  const x=Math.min(Math.max(selRect.left-root.left+27,Math.max(12,refs.sidebar.getBoundingClientRect().right-root.left+17)),root.width-width-12);
  let y=selRect.top-root.top-refs.toolbar.offsetHeight-22;
  const titleRect=refs.title.getBoundingClientRect();
  // Near the beginning of a note, show the floating toolbar below the selection
  // instead of obscuring the note title.
  if(y<60||(root.top+y<titleRect.bottom+6&&root.top+y+refs.toolbar.offsetHeight>titleRect.top-2))y=selRect.bottom-root.top+11;
  refs.toolbar.style.left=Math.round(x)+'px';refs.toolbar.style.top=Math.round(y)+'px';
  const parent=range.commonAncestorContainer.nodeType===1?range.commonAncestorContainer:range.commonAncestorContainer.parentElement;
  const tag=parent?.closest?.('h1,h2,h3,h4,h5,h6')?.tagName?.toLowerCase()||'p';
  $('#heading-label').textContent=tag==='p'?'Aa':tag.toUpperCase();
  refs.headingPopover.querySelectorAll('[data-heading]').forEach(b=>b.classList.toggle('active',b.dataset.heading===tag));
  for(const b of refs.toolbar.querySelectorAll('[data-format]')){
   const c=b.dataset.format;
   if(['bold','italic','underline','strikeThrough'].includes(c)){
    try{const active=!!document.queryCommandState(c);b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active))}catch{b.classList.remove('selected');b.setAttribute('aria-pressed','false')}
   }
  }
 }

 // All structural edits use the existing history/recovery pipeline.
 function cursorRange(){const s=window.getSelection();if(!s?.rangeCount)return null;const r=s.getRangeAt(0);return refs.editor.contains(r.startContainer)&&refs.editor.contains(r.endContainer)?r:null;}
 function caretAt(node,atEnd=false){const r=document.createRange();r.selectNodeContents(node);r.collapse(!atEnd);const s=window.getSelection();s.removeAllRanges();s.addRange(r);refs.editor.focus({preventScroll:true});}
 function structuralEdit(fn){
  if(editorFrozen()||!state?.activeId)return false;
  commitHistory();const before=editSnapshot();history?.resetCurrent(state.activeId,before);
  try{fn();sanitizeHTML(refs.editor.innerHTML);queueSave();countV3();if(searchOpen)refreshSearchMatches();return true;}
  catch(e){refs.editor.innerHTML=before.html;refs.scroll.scrollTop=before.scroll;preservedRange=null;const a=before.selection?.anchor&&nodeFor(before.selection.anchor),b=before.selection?.focus&&nodeFor(before.selection.focus);if(a&&b){try{window.getSelection().setBaseAndExtent(a,before.selection.a,b,before.selection.f);}catch{}}queueSave();report(e);return false;}
 }
 const editorContext=$('#editor-context'),caseContext=$('#editor-case');
 let contextSelection=null;
 const caseNames=[
  ['upper','Верхний','Upper'],['lower','Нижний','Lower'],['sentence','Предложения','Sentence'],
  ['title','Заглавные','Title'],['invert','Обратный','Invert']
 ];
 function closeEditorContext(){
  editorContext.hidden=true;caseContext.hidden=true;contextSelection=null;
 }
 function placeEditorMenu(menu,x,y){
  const root=refs.win.getBoundingClientRect();
  menu.style.maxHeight=Math.max(0,root.height-12)+'px';menu.hidden=false;
  menu.style.left=Math.max(6,Math.min(x-root.left,root.width-menu.offsetWidth-6))+'px';
  menu.style.top=Math.max(6,Math.min(y-root.top,root.height-menu.offsetHeight-6))+'px';
 }
 function contextItem(menu,label,action,{icon,disabled=false}={}){
  const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');
  if(icon)button.innerHTML='<svg aria-hidden="true"><use href="#i-'+icon+'"/></svg>';
  const text=document.createElement('span');text.textContent=label;button.append(text);
  button.disabled=disabled;button.addEventListener('click',action);menu.append(button);return button;
 }
 function useEditorSelection(callback){
  const saved=contextSelection;closeMenus();
  if(!saved||state!==saved.project||state.activeId!==saved.noteId)return;
  if(saved.title){
   if(projectOperation||state.locked||lockPending||refs.title.hidden||refs.title.disabled)return;
   refs.title.focus({preventScroll:true});
   refs.title.setSelectionRange(saved.start,saved.end,saved.direction);
   callback();
   return;
  }
  if(editorFrozen()||
   !refs.editor.contains(saved.range.startContainer)||!refs.editor.contains(saved.range.endContainer))return;
  refs.editor.focus({preventScroll:true});
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(saved.range);
  if(saved.backward)selection.setBaseAndExtent(saved.range.endContainer,saved.range.endOffset,saved.range.startContainer,saved.range.startOffset);
  callback(saved.range,saved.backward);
 }
 function showTitleContext(event){
  event.preventDefault();
  if(!state?.activeId||state.locked||lockPending||projectOperation||refs.title.hidden||!refs.dialog.hidden)return;
  const keyboard=event.type==='keydown';
  const {selectionStart:start,selectionEnd:end,selectionDirection:direction,readOnly,value}=refs.title;
  closeMenus();refs.toolbar.hidden=true;
  contextSelection={project:state,noteId:state.activeId,title:true,start,end,direction};
  editorContext.replaceChildren();editorContext.onpointerover=null;
  const add=(ru,en,action,disabled=false)=>contextItem(editorContext,L(ru,en),()=>useEditorSelection(action),{disabled});
  const clipboard=action=>()=>{void Promise.resolve(api.editorClipboard?api.editorClipboard(action):document.execCommand(action)).catch(report);};
  add('Отменить','Undo',()=>applyHistory('undo'),readOnly||undoButton?.disabled);
  add('Повторить','Redo',()=>applyHistory('redo'),readOnly||redoButton?.disabled);
  add('Вырезать','Cut',clipboard('cut'),readOnly||start===end);
  add('Копировать','Copy',clipboard('copy'),start===end);
  add('Вставить','Paste',clipboard('paste'),readOnly);
  add('Выделить всё','Select all',()=>refs.title.select(),!value);
  const bounds=refs.title.getBoundingClientRect();
  placeEditorMenu(editorContext,keyboard?bounds.left:event.clientX,keyboard?bounds.bottom:event.clientY);
  if(keyboard)editorContext.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
 }
 function applyTextCase(range,backward,mode){
  const runs=[];
  const walker=document.createTreeWalker(range.commonAncestorContainer.nodeType===3?range.commonAncestorContainer.parentNode:range.commonAncestorContainer,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
  let lastBlock=null,run;
  for(let node=walker.nextNode();node;node=walker.nextNode()){
   if(!range.intersectsNode(node))continue;
   if(node.nodeName==='BR'){lastBlock=null;continue;}
   if(node.nodeType!==3)continue;
   const start=node===range.startContainer?range.startOffset:0,end=node===range.endContainer?range.endOffset:node.length;
   if(start>=end)continue;
   const block=node.parentElement.closest('p,li,th,td,div,blockquote,h1,h2,h3,h4,h5,h6')||refs.editor;
   if(block!==lastBlock){run=[];runs.push(run);lastBlock=block;}
   run.push({node,start,end,text:node.data.slice(start,end),replacement:''});
  }
  const toUpper=value=>value.toLocaleUpperCase(settings.language);
  const toLower=value=>value.toLocaleLowerCase(settings.language);
  for(const run of runs){
   const text=run.map(part=>part.text).join(''),initials=new Set();
   if(mode==='sentence'||mode==='title'){
    const granularity=mode==='title'?'word':'sentence';
    for(const segment of new Intl.Segmenter(settings.language,{granularity}).segment(text)){
     if(mode==='title'&&!segment.isWordLike)continue;
     let offset=segment.index;
     for(const ch of segment.segment){if(toLower(ch)!==toUpper(ch)){initials.add(offset);break;}offset+=ch.length;}
    }
   }
   let offset=0;
   for(const part of run){
    for(const ch of part.text){
     const high=toUpper(ch),low=toLower(ch);
     part.replacement+=mode==='invert'?(ch===high?low:high):mode==='upper'||initials.has(offset)?high:low;
     offset+=ch.length;
    }
   }
  }
  const parts=runs.flat();
  if(!parts.some(part=>part.text!==part.replacement))return;
  structuralEdit(()=>{
   for(const part of parts)if(part.text!==part.replacement)part.node.replaceData(part.start,part.end-part.start,part.replacement);
   const first=parts[0],last=parts.at(-1),end=last.start+last.replacement.length;
   const selection=window.getSelection();selection.setBaseAndExtent(...(backward?
    [last.node,end,first.node,first.start]:[first.node,first.start,last.node,end]));
  });
  commitHistory();
 }
 function showEditorContext(params){
  if(editorFrozen()||!state?.activeId||!refs.dialog.hidden)return;
  if(!params.keyboard&&(!Number.isFinite(params.x)||!Number.isFinite(params.y)||
   !refs.editor.contains(document.elementFromPoint(params.x,params.y))))return;
  if(params.keyboard&&document.activeElement!==refs.editor)return;
  const selection=window.getSelection(),range=cursorRange()?.cloneRange();
  if(!range)return;
  const anchor=range.getBoundingClientRect(),editorRect=refs.editor.getBoundingClientRect();
  const backward=selection.anchorNode===range.endContainer&&selection.anchorOffset===range.endOffset&&!range.collapsed;
  closeMenus();refs.toolbar.hidden=true;contextSelection={project:state,noteId:state.activeId,range,backward};
  editorContext.replaceChildren();caseContext.replaceChildren();
  const add=(ru,en,fn,opts)=>contextItem(editorContext,L(ru,en),fn,opts);
  const runClipboard=(action,suggestion)=>useEditorSelection(()=>void Promise.resolve(
   api.editorClipboard?api.editorClipboard(action,suggestion):document.execCommand(action)).catch(report));
  if(params.misspelled){
   for(const suggestion of params.suggestions)contextItem(editorContext,suggestion,()=>runClipboard('spelling',suggestion));
   if(!params.suggestions.length)add('Нет предложений','No suggestions',null,{disabled:true});
  }
  add('Отменить','Undo',()=>useEditorSelection(()=>applyHistory('undo')),{disabled:undoButton?.disabled});
  add('Повторить','Redo',()=>useEditorSelection(()=>applyHistory('redo')),{disabled:redoButton?.disabled});
  add('Вырезать','Cut',()=>runClipboard('cut'),{disabled:!params.cut});
  add('Копировать','Copy',()=>runClipboard('copy'),{disabled:!params.copy});
  add('Вставить','Paste',()=>runClipboard('paste'),{disabled:!params.paste});
  add('Выделить всё','Select all',()=>useEditorSelection(()=>window.getSelection().selectAllChildren(refs.editor)));
  const caseButton=add('Регистр','Case',()=>openCase(true),{icon:'case',disabled:range.collapsed||!range.toString().trim()});
  caseButton.setAttribute('aria-haspopup','menu');caseButton.setAttribute('aria-expanded','false');
  caseButton.insertAdjacentHTML('beforeend','<svg class="chevron" aria-hidden="true"><use href="#i-chevron-right"/></svg>');
  caseButton.addEventListener('pointerenter',()=>{if(!caseButton.disabled)openCase(false);});
  editorContext.onpointerover=event=>{
   const item=event.target.closest('button');
   if(item&&item!==caseButton){caseContext.hidden=true;caseButton.setAttribute('aria-expanded','false');}
  };
  add('Чек-лист','Checklist',()=>useEditorSelection(()=>{preservedRange=null;toggleChecklist();}),{icon:'bullets'});
  add('Таблица…','Table…',()=>useEditorSelection(()=>void tableAction('manage-or-insert',params.x,params.y)),{icon:'plus'});
  for(const [mode,ru,en] of caseNames)contextItem(caseContext,L(ru,en),()=>useEditorSelection((r,back)=>applyTextCase(r,back,mode)));
  function openCase(focus){
   const row=caseButton.getBoundingClientRect(),root=refs.win.getBoundingClientRect();
   caseContext.hidden=false;const width=caseContext.offsetWidth;
   const right=row.right+5,left=row.left-width-5;
   const x=right+width<=root.right-6?right:left>=root.left+6?left:row.left;
   placeEditorMenu(caseContext,x,x===row.left?row.bottom:row.top);
   caseButton.setAttribute('aria-expanded','true');
   if(focus)caseContext.querySelector('button')?.focus({preventScroll:true});
  }
  const x=params.keyboard?(anchor.width?anchor.left:editorRect.left+10):params.x;
  const y=params.keyboard?(anchor.height?anchor.bottom:editorRect.top+10):params.y;
  placeEditorMenu(editorContext,x,y);
  if(params.keyboard)editorContext.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
 }
 function bindEditorContext(){
  api.onEditorContext?.(showEditorContext);
  const showFromDOM=e=>{
   e.preventDefault();
   const selected=Boolean(cursorRange()&&!cursorRange().collapsed);
   showEditorContext({x:e.clientX,y:e.clientY,keyboard:e.type==='keydown',copy:selected,cut:selected,paste:true});
  };
  if(!api.onEditorContext)refs.editor.addEventListener('contextmenu',showFromDOM);
  refs.editor.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')showFromDOM(e);});
  refs.title.addEventListener('contextmenu',showTitleContext);
  refs.title.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')showTitleContext(e);});
  for(const menu of [editorContext,caseContext]){
   menu.addEventListener('pointerdown',e=>e.preventDefault());
   menu.addEventListener('keydown',e=>{
    const buttons=[...menu.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
    if(e.key==='Escape'||e.key==='ArrowLeft'&&menu===caseContext){
     e.preventDefault();e.stopPropagation();
     if(menu===caseContext){
      const parent=editorContext.querySelector('[aria-haspopup]');
      caseContext.hidden=true;parent?.setAttribute('aria-expanded','false');parent?.focus();
     }else useEditorSelection(()=>{});
    }else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)&&buttons.length){
     e.preventDefault();
     const target=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+buttons.length+(e.key==='ArrowUp'?-1:1))%buttons.length;
     buttons[target].focus();
    }else if(e.key==='ArrowRight'&&buttons[index]?.hasAttribute('aria-haspopup')){
     e.preventDefault();buttons[index].click();
    }
   });
  }
 }
 const attachmentSurface=$('#editor-surface'),attachmentOverlay=$('#attachment-overlay'),attachmentToggle=$('#attachment-toggle');
 const attachmentPanel=$('#attachment-panel'),attachmentMenu=$('#attachment-menu');
 let attachmentOpen=false,attachmentHover=false,attachmentTimer,attachmentMenuAnchor=null,attachmentData=null,attachmentProgress=null;

 function syncAttachmentButton(){
  const available=Boolean(api.listAttachments&&state?.activeId&&!state.locked&&!lockPending);
  attachmentOverlay.hidden=!available;
  attachmentOverlay.classList.toggle('without-toggle',settings.attachmentButton===false);
  attachmentToggle.hidden=!available||settings.attachmentButton===false||!attachmentOpen&&!attachmentHover;
  attachmentToggle.setAttribute('aria-label',L('Вложения','Attachments'));
  attachmentToggle.setAttribute('aria-expanded',String(attachmentOpen));
  const count=readNote()?.attachmentCount||0,badge=attachmentToggle.querySelector('span');
  badge.hidden=!count;badge.textContent=count;
 }
 function closeAttachmentMenu(refocus=false){
  attachmentMenu.hidden=true;
  if(attachmentMenuAnchor){attachmentMenuAnchor.setAttribute('aria-expanded','false');if(refocus)attachmentMenuAnchor.focus();}
  attachmentMenuAnchor=null;
 }
 function closeAttachmentPanel(refocus=false){
  if(!attachmentOpen)return;
  attachmentOpen=false;attachmentData=null;attachmentProgress=null;
  attachmentPanel.hidden=true;attachmentPanel.replaceChildren();closeAttachmentMenu();
  syncAttachmentButton();
  if(refocus)(attachmentToggle.hidden?refs.list.querySelector('.note-row.active')||refs.editor:attachmentToggle).focus({preventScroll:true});
 }
 function attachmentText(host,tag,value,className){
  const el=document.createElement(tag);el.textContent=value;if(className)el.className=className;host.append(el);return el;
 }
 function attachmentButton(host,label,picture,onclick){
  const button=document.createElement('button');button.type='button';
  button.className='attachment-tool';
  button.innerHTML='<svg aria-hidden="true"><use href="#i-'+picture+'"/></svg>';
  button.setAttribute('aria-label',label);
  button.addEventListener('click',onclick);host.append(button);return button;
 }
 function attachmentSize(bytes){
  const scale=bytes<1024?1:bytes<1024**2?1024:bytes<1024**3?1024**2:1024**3;
  const units=scale===1?L('Б','B'):scale===1024?L('Кб','Kb'):scale===1024**2?L('Мб','Mb'):L('Гб','Gb');
  return new Intl.NumberFormat(settings.language,{maximumFractionDigits:1}).format(bytes/scale)+' '+units;
 }
 function drawAttachmentPanel(focus=false){
  if(!attachmentOpen)return;
  closeAttachmentMenu();attachmentPanel.replaceChildren();
  const label=L('Вложения','Attachments'),data=attachmentData;
  const head=attachmentText(attachmentPanel,'div','','attachment-head');
  head.insertAdjacentHTML('afterbegin','<svg aria-hidden="true"><use href="#i-paperclip"/></svg>');
  attachmentText(head,'strong',label);
  if(data)attachmentText(head,'span',data.files.length,'attachment-counter');
  if(!noteReadOnly())attachmentButton(head,L('Прикрепить файлы','Attach files'),'plus',()=>void editAttachments()).disabled=projectOperation;
  attachmentButton(head,L('Закрыть','Close'),'x',()=>closeAttachmentPanel(true));
  attachmentPanel.setAttribute('aria-label',label);
  const files=attachmentText(attachmentPanel,'div','','attachment-list');
  if(!data?.files.length)attachmentText(files,'p',data?L('Нет вложений','No attachments'):L('Загрузка…','Loading…'),'attachment-muted attachment-empty');
  for(const file of data?.files||[]){
   const row=attachmentText(files,'div','','attachment-file');
   const picture=/\.(?:png|jpe?g|gif|webp|bmp)$/i.test(file.name)?'image':/\.(?:xlsx|ods)$/i.test(file.name)?'sheet':'note';
   row.insertAdjacentHTML('afterbegin','<svg aria-hidden="true"><use href="#i-'+picture+'"/></svg>');
   const detail=attachmentText(row,'div','','attachment-details');
   attachmentText(detail,'div',file.name,'attachment-filename').setAttribute('aria-label',file.name);
   attachmentText(detail,'div',attachmentSize(file.size),'attachment-muted');
   const more=attachmentButton(row,L('Действия с файлом','File actions')+' · '+file.name,'more',()=>openAttachmentMenu(file,more));
   more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');more.disabled=projectOperation;
  }
  const foot=attachmentText(attachmentPanel,'div','','attachment-foot');
  if(data){
   const sum=data.files.reduce((total,file)=>total+file.size,0);
   attachmentText(foot,'div',L('Размер вложений заметки','Note attachment size')+' · '+attachmentSize(sum),'attachment-muted');
   attachmentText(foot,'div',L('Хранилище вложений','Attachment storage')+' · '+attachmentSize(data.used)+' / '+attachmentSize(data.quota),'attachment-muted');
   if(data.used*5>=data.quota*4)attachmentText(foot,'div',L('Использовано 80% квоты или больше','80% or more of the quota is in use'),'attachment-warning').setAttribute('role','status');
  }
  if(attachmentProgress){
   const progress=attachmentText(foot,'div','','attachment-progress');
   attachmentText(progress,'span',attachmentProgress).setAttribute('role','status');
   attachmentButton(progress,L('Отмена','Cancel'),'x',()=>void api.cancelAttachment().catch(report));
  }
  if(focus)attachmentPanel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
 }
 function openAttachmentMenu(file,anchor){
  const wasOpen=attachmentMenuAnchor===anchor&&!attachmentMenu.hidden;
  closeMenus();if(wasOpen)return;
  const row=anchor.getBoundingClientRect();
  attachmentMenu.replaceChildren();attachmentMenuAnchor=anchor;anchor.setAttribute('aria-expanded','true');
  for(const [id,ru,en,picture] of [['open','Открыть','Open','export'],['save','Сохранить как…','Save as…','download'],['remove','Удалить','Delete','trash']]){
   const item=contextItem(attachmentMenu,L(ru,en),()=>{closeAttachmentMenu();void editAttachments({id,file});},{icon:picture,disabled:id==='remove'&&noteReadOnly()});
   if(id==='remove')item.classList.add('danger');
  }
  attachmentMenu.hidden=false;
  placeEditorMenu(attachmentMenu,row.right-attachmentMenu.offsetWidth,row.bottom+3);
  attachmentMenu.querySelector('button')?.focus({preventScroll:true});
 }
 function attachmentRequest(){return {project:state.projectId,session:state.attachmentSession,note:state.activeId};}
 function stillOnAttachment(request){
  return state?.projectId===request.project&&state.attachmentSession===request.session&&state.activeId===request.note&&!lockPending&&!state.locked;
 }
 async function openNoteAttachments(id,focus=false){
  if(!api.listAttachments||!state||state.locked)return;
  if(id!==state.activeId)await selectNote(id);
  if(state?.activeId!==id||state.locked||lockPending)return;
  if(attachmentOpen)return closeAttachmentPanel(true);
  const request=attachmentRequest();
  attachmentOpen=true;attachmentPanel.hidden=false;syncAttachmentButton();drawAttachmentPanel();
  try{
   const data=await api.listAttachments(request);
   if(attachmentOpen&&stillOnAttachment(request)){attachmentData=data;drawAttachmentPanel(focus);}
  }catch(error){if(attachmentOpen&&stillOnAttachment(request)){closeAttachmentPanel();report(error);}}
 }
 function editAttachments({id='add',file,files}={}){
  if(!state?.activeId||state.locked||lockPending||!refs.dialog.hidden||(['add','remove'].includes(id)&&noteReadOnly()))return;
  return runProjectTask(async()=>{
   if(!await flush())return;
   const request=attachmentRequest(),params={...request,file:file?.id};
   if(id==='remove'&&!await dialogBox({title:L('Удалить вложение?','Remove attachment?'),message:file.name,confirm:L('Удалить','Delete')}))return;
   if((id==='open'||id==='save')&&state.encrypted){
    if(!await dialogBox({title:L('Вложение защищенного проекта','Attachment from an encrypted project'),
     message:L('Внешняя копия файла не будет зашифрована. Приложение не может управлять внешними программами.',
      'The external copy will be unencrypted. Nocturne Notes cannot control external apps.'),confirm:L('Продолжить','Continue')}))return;
    params.confirmPlaintext=true;
   }
   if(!stillOnAttachment(request))return;
   const stayedOpen=attachmentOpen;
   let response;
   try{
    if(id==='add'){
     if(files?.length>128)throw Error(L('Выберите до 128 файлов за один раз','Select up to 128 files at a time'));
     attachmentProgress=L('Прикрепление файлов…','Attaching files…');drawAttachmentPanel();
     response=await api.addAttachments(request,files);
    }else if(id==='remove')response=await api.removeAttachment(params);
    else{
     attachmentProgress=id==='open'?L('Открытие вложения…','Opening attachment…'):L('Сохранение вложения…','Saving attachment…');drawAttachmentPanel();
     await (id==='open'?api.openAttachment(params):api.saveAttachment(params));
    }
   }finally{attachmentProgress=null;}
   if(!stillOnAttachment(request))return;
   if(response?.files){
    readNote().attachmentCount=response.files.length;renderList();syncAttachmentButton();
    if(stayedOpen&&attachmentOpen)attachmentData=response;
   }
   const results=response?.result;
   const failed=results?.some(entry=>!entry.added);
   if(results?.length&&(failed||response.cancelled)&&!lockPending){
    const count=results.filter(entry=>entry.added).length;
    refs.dialog.classList.add('attachment-result');
    try{
     const notice=dialogBox({title:L('Результат','Result'),confirm:L('Готово','Done'),hideCancel:true,optionsHtml:'<div class="attachment-results"></div>'});
     const host=refs.dialogOptions.firstElementChild;
     attachmentText(host,'p',L('Добавлено','Added')+' · '+count);
     for(const result of results){
      const row=attachmentText(host,'div','','attachment-result-row');
      attachmentText(row,'strong',result.name);
      attachmentText(row,'span',result.added?L('Добавлено','Added'):result.message);
     }
     if(response.cancelled)attachmentText(host,'p',L('Прикрепление отменено','Attachment operation cancelled'));
     await notice;
    }finally{refs.dialog.classList.remove('attachment-result');}
   }else if(response?.cancelled)toast(L('Прикрепление отменено','Attachment operation cancelled'));
  }).finally(()=>drawAttachmentPanel(attachmentOpen));
 }
 function bindAttachments(){
  if(!api.listAttachments)return;
  const corner=e=>{
   const r=attachmentSurface.getBoundingClientRect();
   return e.clientX>=r.right-76&&e.clientX<r.right-3&&e.clientY>=r.bottom-76&&e.clientY<r.bottom-3;
  };
  const hover=value=>{
   if(attachmentTimer?.value===value||attachmentHover===value&&!attachmentTimer)return;
   clearTimeout(attachmentTimer?.id);attachmentTimer=null;
   if(attachmentHover!==value)attachmentTimer={value,id:setTimeout(()=>{attachmentTimer=null;attachmentHover=value;syncAttachmentButton();},value?120:300)};
  };
  attachmentSurface.addEventListener('pointermove',e=>{if(settings.attachmentButton!==false)hover(corner(e)||attachmentToggle.contains(e.target));},{passive:true});
  attachmentSurface.addEventListener('pointerleave',()=>hover(false));
  attachmentToggle.addEventListener('click',()=>void openNoteAttachments(state.activeId,true));
  document.addEventListener('pointerdown',e=>{
   if(!attachmentOpen||e.target.closest('#attachment-overlay,#attachment-menu,#app-menu,#menu-toggle,#dialog-backdrop'))return;
   closeAttachmentPanel();
  });
  attachmentSurface.addEventListener('dragover',e=>{
   if(noteReadOnly()||editorFrozen()||!e.dataTransfer?.types.includes('Files')||
    !attachmentPanel.contains(e.target)&&!(settings.attachmentButton!==false&&corner(e)))return;
   e.preventDefault();e.dataTransfer.dropEffect='copy';hover(true);
  });
  attachmentSurface.addEventListener('drop',e=>{
   if(!e.dataTransfer?.files.length)return;
   e.preventDefault();
   if(!noteReadOnly()&&!editorFrozen()&&(attachmentPanel.contains(e.target)||settings.attachmentButton!==false&&corner(e))){
    const files=[...e.dataTransfer.files];void (attachmentOpen?Promise.resolve():openNoteAttachments(state.activeId)).then(()=>editAttachments({files}));
   }
  });
  attachmentMenu.addEventListener('keydown',e=>{
   const items=[...attachmentMenu.querySelectorAll('button:not(:disabled)')],current=items.indexOf(document.activeElement);
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeAttachmentMenu(true);}
   else if(items.length&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
    e.preventDefault();items[e.key==='Home'?0:e.key==='End'?items.length-1:(current+items.length+(e.key==='ArrowUp'?-1:1))%items.length].focus();
   }
  });
  api.onAttachmentProgress?.(progress=>{
   if(!stillOnAttachment(progress)||!attachmentOpen)return;
   attachmentProgress=L('Файл','File')+' '+progress.index+' / '+progress.total;drawAttachmentPanel();
  });
  api.onAttachmentCleanup?.(()=>toast(L('Временная копия занята. Очистка будет повторена.','A temporary copy is in use. Cleanup will retry.')));
 }
 const elementAt=n=>n?.nodeType===1?n:n?.parentElement;
 const checklistAt=n=>elementAt(n)?.closest('ul[data-checklist="1"]>li');
 function removeChecklist(list,range){
  if(list.dataset.checklistOrigin==='list'){
   delete list.dataset.checklist;delete list.dataset.checklistOrigin;
   for(const item of list.children)delete item.dataset.checked;
   return;
  }
  const items=[...list.children],paragraphs=items.map(()=>document.createElement('p'));
  const selection=window.getSelection(),backward=!range.collapsed&&selection.anchorNode===range.endContainer&&selection.anchorOffset===range.endOffset;
  const endpoint=(node,offset)=>{
   if(node===list){
    if(offset>=items.length)return [paragraphs.at(-1),items.at(-1).childNodes.length];
    return [paragraphs[offset],0];
   }
   const item=items.indexOf(node);
   return item<0?[node,offset]:[paragraphs[item],offset];
  };
  if(!items.length)return;
  const start=endpoint(range.startContainer,range.startOffset),end=endpoint(range.endContainer,range.endOffset);
  for(const [i,p] of paragraphs.entries()){
   p.append(...items[i].childNodes);
   if(!p.firstChild)p.append(document.createElement('br'));
  }
  list.replaceWith(...paragraphs);
  selection.setBaseAndExtent(...(backward?[...end,...start]:[...start,...end]));
  preservedRange=cursorRange()?.cloneRange()||null;
 }
 function toggleChecklist(){
  restoreRange();const r=cursorRange();if(!r)return;
  if(elementAt(r.startContainer)?.closest('table')||elementAt(r.endContainer)?.closest('table'))return;
  structuralEdit(()=>{
   const li=elementAt(r.startContainer)?.closest('li'),list=li?.parentElement;
   if(list&&list===elementAt(r.endContainer)?.closest('li')?.parentElement&&list.tagName==='UL'){
    if(list.dataset.checklist==='1'){removeChecklist(list,r);return;}
    if(list.querySelector('ul,ol,table'))throw Error(L('Вложенные чек-листы не поддерживаются','Nested checklists are not supported'));
    list.dataset.checklist='1';list.dataset.checklistOrigin='list';for(const item of list.children)item.dataset.checked='0';return;
   }
   document.execCommand('insertUnorderedList',false,null);
   const next=elementAt(window.getSelection()?.anchorNode)?.closest('ul');
   if(!next||next.closest('li')||next.querySelector('ul,ol,table'))throw Error(L('Выберите один уровень списка','Select a single list level'));
   next.dataset.checklist='1';for(const item of next.children)item.dataset.checked='0';
  });
 }
 function toggleCheck(li){structuralEdit(()=>li.dataset.checked=li.dataset.checked==='1'?'0':'1');}
 function exitCheck(li){
  const list=li.parentElement,p=document.createElement('p'),tail=list.cloneNode(false);
  while(li.nextElementSibling)tail.appendChild(li.nextElementSibling);
  while(li.firstChild)p.appendChild(li.firstChild);if(!p.firstChild)p.appendChild(document.createElement('br'));
  list.after(p);if(tail.children.length)p.after(tail);li.remove();if(!list.children.length)list.remove();caretAt(p);
 }
 function checklistKey(e){
  if(e.isComposing||editorFrozen())return;
  const r=cursorRange();if(!r)return;const li=checklistAt(r.startContainer);if(!li||li!==checklistAt(r.endContainer))return;
  if(e.ctrlKey&&e.code==='Space'){e.preventDefault();e.stopPropagation();toggleCheck(li);return;}
  if(e.key==='Tab'){e.preventDefault();return;}
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.stopPropagation();structuralEdit(()=>{
   if(!r.collapsed)r.deleteContents();
   if(!li.textContent.trim()){exitCheck(li);return;}
   const tail=document.createRange();tail.selectNodeContents(li);tail.setStart(r.startContainer,r.startOffset);
   const next=document.createElement('li');next.dataset.checked='0';next.appendChild(tail.extractContents());if(!next.textContent.trim())next.replaceChildren(document.createElement('br'));if(!li.firstChild)li.appendChild(document.createElement('br'));li.after(next);caretAt(next);
  });return;}
  if(e.key==='Backspace'&&r.collapsed){const before=document.createRange();before.selectNodeContents(li);before.setEnd(r.startContainer,r.startOffset);if(!before.toString()){e.preventDefault();structuralEdit(()=>exitCheck(li));}}
 }
  const markerPalette=['#f0d875','#b8dca4','#a9cfe4','#86a8eb','#e6b5c3','#efc4a0','#c9b7e5'];
 const selectionBlocks=new Set(['P','DIV','H1','H2','H3','H4','H5','H6','UL','OL','LI','TABLE','TR','TD','BLOCKQUOTE']);
 function selectedTextPieces(r,limit=Infinity,viewport=null){
  const root=r.commonAncestorContainer,pieces=[];
  const walker=document.createTreeWalker(root,viewport?NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT:NodeFilter.SHOW_TEXT,viewport?node=>{
   if(node.nodeType===Node.TEXT_NODE)return NodeFilter.FILTER_ACCEPT;
   if(selectionBlocks.has(node.tagName)){
    if(!r.intersectsNode(node))return NodeFilter.FILTER_REJECT;
    const box=node.getBoundingClientRect();
    if(box.bottom<viewport.top-12||box.top>viewport.bottom+12)return NodeFilter.FILTER_REJECT;
   }
   return NodeFilter.FILTER_SKIP;
  }:null);
  let node=root.nodeType===Node.TEXT_NODE?root:walker.nextNode();
  for(;node;node=walker.nextNode()){
   if(!node.length||!r.intersectsNode(node))continue;
   const a=node===r.startContainer?r.startOffset:0,b=node===r.endContainer?r.endOffset:node.length;
   if(b<=a)continue;
   if(pieces.length===limit)return null;
   pieces.push({node,a,b});
  }
  return pieces;
 }
 const selectionLayer=$('#editor-selection-paint');
 let selectionPaintFrame=0,selectionPaintTimer=0;
 function paintEditorSelection(){
  const reset=()=>{
   selectionLayer.hidden=true;
   refs.editor.classList.remove('selection-painted');
  };
  const selected=selectionInsideEditor();
  if(!selected||!document.hasFocus()||state?.locked||lockPending||autoRequest||window.matchMedia('(forced-colors: active)').matches){reset();return;}
  const viewport=refs.scroll.getBoundingClientRect();
  const pieces=selectedTextPieces(selected,600,viewport);
  if(!pieces||pieces.some(({node})=>node.parentElement.closest('[style*="background"],mark'))){reset();return;}
  const measure=document.createRange(),rects=[],fontSizes=new Map();
  for(const {node,a,b} of pieces){
   measure.setStart(node,a);measure.setEnd(node,b);
   const element=node.parentElement,table=element.closest('table'),clip=table?.getBoundingClientRect();
   if(!fontSizes.has(element))fontSizes.set(element,parseFloat(getComputedStyle(element).fontSize));
   const fontSize=fontSizes.get(element);
   for(const r of measure.getClientRects()){
    if(r.bottom<viewport.top-12||r.top>viewport.bottom+12)continue;
    const left=Math.max(r.left,clip?.left??r.left),right=Math.min(r.right,clip?.right??r.right);
    if(right<=left||r.height<=0)continue;
    const center=(r.top+r.bottom)/2,bandHeight=Math.min(r.height,fontSize+1);
    // Font boxes include space above the letters. Inset the band and shift it toward the ink.
    const inkCenter=center+Math.min((r.height-bandHeight)/2,fontSize*.065);
    rects.push({left,right,top:inkCenter-bandHeight/2,bottom:inkCenter+bandHeight/2,center,height:r.height});
    if(rects.length>2400){reset();return;}
   }
  }
  rects.sort((a,b)=>a.center-b.center);
  const lines=[];
  for(const rect of rects){
   const last=lines.at(-1);
   if(last&&rect.center-last.center<Math.min(rect.height,last.height)*.45){
    last.top=Math.min(last.top,rect.top);last.bottom=Math.max(last.bottom,rect.bottom);last.rects.push(rect);
   }else lines.push({...rect,rects:[rect]});
  }
  if(!lines.length){reset();return;}
  const scale=Math.min(2,window.devicePixelRatio||1);
  const surface=selectionLayer.parentElement.getBoundingClientRect();
  selectionLayer.hidden=false;
  const box=selectionLayer.getBoundingClientRect();
  const width=Math.round(box.width*scale),height=Math.round(box.height*scale);
  if(width<1||height<1){reset();return;}
  if(selectionLayer.width!==width)selectionLayer.width=width;
  if(selectionLayer.height!==height)selectionLayer.height=height;
  const ctx=selectionLayer.getContext('2d');
  if(!ctx){reset();return;}
  ctx.clearRect(0,0,width,height);
  ctx.fillStyle=getComputedStyle(refs.editor).getPropertyValue('--nn-selection-fill').trim();
  const x=value=>Math.round((value-box.left)*scale),y=value=>Math.round((value-box.top)*scale);
  for(let i=0;i<lines.length;i++){
   const line=lines[i],before=lines[i-1],after=lines[i+1];
   const start=before?(before.center+line.center)/2:line.top;
   const end=after?(line.center+after.center)/2:line.bottom;
   for(const rect of line.rects){
    const l=x(Math.max(rect.left,viewport.left,surface.left)),r=x(Math.min(rect.right,viewport.right,surface.right));
    const t=y(Math.max(rect.top,start,viewport.top)),b=y(Math.min(rect.bottom,end,viewport.bottom));
    if(r>l&&b>t)ctx.fillRect(l,t,r-l,b-t);
   }
  }
  refs.editor.classList.add('selection-painted');
 }
 function flushEditorSelectionPaint(){
  cancelAnimationFrame(selectionPaintFrame);
  clearTimeout(selectionPaintTimer);
  selectionPaintFrame=selectionPaintTimer=0;
  paintEditorSelection();
 }
 function scheduleEditorSelectionPaint(){
  if(selectionPaintFrame)return;
  selectionPaintFrame=requestAnimationFrame(flushEditorSelectionPaint);
  // The native Edit menu can leave the renderer waiting for its next frame.
  selectionPaintTimer=setTimeout(flushEditorSelectionPaint,48);
 }
 function decorateMarkers(){
  for(const span of refs.editor.querySelectorAll('span[style*="background-color"],span[data-editor-marker]')){
   const color=window.NocturneContent.safeColor(span.style.backgroundColor);
   span.toggleAttribute('data-editor-marker',!!color);
   if(color)span.style.setProperty('--nn-marker-color',color);else span.style.removeProperty('--nn-marker-color');
  }
 }
 function inlineColor(node,property){
  for(let el=node.parentElement;el&&el!==refs.editor;el=el.parentElement){
   const value=el.style.getPropertyValue(property)||(property==='color'&&el.tagName==='FONT'?el.getAttribute('color'):'');
   const color=window.NocturneContent.safeColor(value);
   if(color)return color;
  }
  return '';
 }
 function isolateInlineText(node,property){
  let current=node;
  while(current.parentElement&&['SPAN','FONT','STRONG','B','EM','I','U','S','STRIKE','A'].includes(current.parentElement.tagName)){
   const parent=current.parentElement,before=parent.cloneNode(false),middle=parent.cloneNode(false),after=parent.cloneNode(false);
   while(parent.firstChild!==current)before.appendChild(parent.firstChild);
   while(current.nextSibling)after.appendChild(current.nextSibling);
   middle.appendChild(current);middle.style.removeProperty(property);
   if(property==='color'&&middle.tagName==='FONT')middle.removeAttribute('color');
   if(!middle.getAttribute('style'))middle.removeAttribute('style');
   if(before.firstChild)parent.before(before);parent.before(middle);if(after.firstChild)parent.before(after);parent.remove();current=middle;
  }
 }
 function editSelectedColor(property,color){
  if(!selectionInsideEditor())restoreRange();
  const r=cursorRange();if(!r||r.collapsed)return;
  const pieces=selectedTextPieces(r);if(!pieces.length)return;
  structuralEdit(()=>{
   for(const piece of pieces.slice().reverse()){
    let n=piece.node;if(piece.b<n.length)n.splitText(piece.b);if(piece.a)n=n.splitText(piece.a);piece.node=n;
    isolateInlineText(n,property);
    if(color){const span=document.createElement('span');span.style.setProperty(property,color);n.before(span);span.appendChild(n);}
   }
   decorateMarkers();
   const s=window.getSelection();s.setBaseAndExtent(pieces[0].node,0,pieces.at(-1).node,pieces.at(-1).node.length);preservedRange=s.getRangeAt(0).cloneRange();
  });
 }
 function markerMenu(){
  const panel=$('#v3-marker');panel.replaceChildren();panel.hidden=!panel.hidden;if(panel.hidden)return;
  refs.colorPopover.hidden=true;refs.headingPopover.hidden=true;
  const r=cursorRange()||preservedRange,pieces=r?selectedTextPieces(r):[];
  for(const color of markerPalette){
   const rgb=window.NocturneContent.safeColor(color),active=pieces.length>0&&pieces.every(({node})=>inlineColor(node,'background-color')===rgb);
   const b=buttonV3(panel,'',()=>{panel.hidden=true;editSelectedColor('background-color',active?null:color);});
   b.title=active?L('Нажмите еще раз, чтобы снять выделение','Click again to remove highlight'):color;
   b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(active));b.style.backgroundColor=color;b.style.setProperty('--swatch',color);
  }
  const clear=buttonV3(panel,L('Нет','None'),()=>{panel.hidden=true;editSelectedColor('background-color',null);});
  clear.className='v3-marker-none';clear.title=L('Убрать выделение маркером','Remove highlight');
  clear.setAttribute('aria-pressed',String(pieces.length>0&&pieces.every(({node})=>!inlineColor(node,'background-color'))));
  const root=refs.win.getBoundingClientRect(),anchor=$('#v3-marker-button').getBoundingClientRect();const top=anchor.bottom-root.top+8;panel.style.maxHeight=Math.max(48,root.height-top-8)+'px';panel.style.overflowY='auto';panel.style.left=Math.max(8,Math.min(anchor.left-root.left,root.width-panel.offsetWidth-8))+'px';panel.style.top=Math.max(8,top)+'px';
 }
 function topEditorBlock(node){let el=elementAt(node);while(el&&el.parentElement!==refs.editor)el=el.parentElement;return el===refs.editor?null:el;}
 const emptyCell=()=>{const td=document.createElement('td');td.appendChild(document.createElement('br'));return td;};
 const tableCells=()=>refs.editor.querySelectorAll('td').length;
 async function tableInsert(range){
  if(!range||!refs.editor.contains(range.startContainer)){
   range=document.createRange();range.selectNodeContents(refs.editor);range.collapse(false);
  }
  const block=topEditorBlock(range.startContainer);const owner=state?.activeId;
  const value=await dialogV3(L('Вставить таблицу','Insert table'),host=>{
   const fields=[];
   for(const [label,max] of [[L('Строки','Rows'),100],[L('Столбцы','Columns'),10]]){const row=document.createElement('label');row.className='v3-setting';const field=document.createElement('input');field.type='number';field.min=1;field.max=max;field.value=3;row.append(label,field);host.appendChild(row);fields.push(field);}
   const grid=document.createElement('div');grid.className='v3-table-grid';for(let y=1;y<=10;y++)for(let x=1;x<=10;x++){const b=buttonV3(grid,'',()=>{fields[0].value=y;fields[1].value=x;resolveDialog(true);});b.title=y+' × '+x;b.setAttribute('aria-label',b.title);b.addEventListener('pointerenter',()=>[...grid.children].forEach((el,i)=>el.classList.toggle('selected',Math.floor(i/10)<y&&i%10<x)));}
   host.prepend(grid);return ()=>fields.map(f=>Number(f.value));
  },'Добавить');
  if(!value||owner!==state?.activeId||!isV3()||autoRequest)return;const [rows,cols]=value;if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||rows>100||cols<1||cols>10||tableCells()+rows*cols>3000){toast(L('Недопустимый размер таблицы','Invalid table size'));return;}
  structuralEdit(()=>{const table=document.createElement('table'),body=document.createElement('tbody');table.appendChild(body);
   for(let y=0;y<rows;y++){const tr=document.createElement('tr');for(let x=0;x<cols;x++)tr.appendChild(emptyCell());body.appendChild(tr);}
   if(block&&refs.editor.contains(block))block.after(table);else refs.editor.appendChild(table);
   if(!table.previousElementSibling){const p=document.createElement('p');p.appendChild(document.createElement('br'));table.before(p);}
   if(!table.nextElementSibling){const p=document.createElement('p');p.appendChild(document.createElement('br'));table.after(p);}caretAt(body.rows[0].cells[0]);});
 }
 async function tableAction(action,x,y,selectedCell=null){
  if(!isV3()||editorFrozen()||!refs.dialog.hidden)return;
  const target=Number.isFinite(x)&&Number.isFinite(y)?document.elementFromPoint(x,y):null;
  let r=cursorRange();if(target&&refs.editor.contains(target)&&Number.isFinite(x)&&Number.isFinite(y)){const point=document.caretRangeFromPoint?.(x,y);if(point&&refs.editor.contains(point.startContainer))r=point;}
  const cell=selectedCell||target?.closest('td')||elementAt(r?.startContainer)?.closest('td');
  if(action==='manage-or-insert'){if(target&&!refs.editor.contains(target))return;action=cell?'manage':'insert';}
  if(action==='insert'){if(!target||refs.editor.contains(target))await tableInsert(r?.cloneRange());return;}
  if(!cell||!refs.editor.contains(cell))return;
  const row=cell.parentElement,table=cell.closest('table'),body=row.parentElement,idx=cell.cellIndex,owner=state?.activeId;
  if(action==='manage'){showTableControls(cell,x,y);return;}
  if(action==='select-table'){selectWholeTable(table);return;}
   const deleteTitle={
    'delete-table':L('Удалить таблицу целиком?','Delete the entire table?'),
    'delete-row':L('Удалить строку?','Delete row?'),
    'delete-column':L('Удалить столбец?','Delete column?')
   }[action];
   if(deleteTitle&&!await dialogBox({title:deleteTitle,message:L('Действие можно отменить через Undo.','You can undo this change.'),confirm:'Удалить'}))return;
  if(owner!==state?.activeId||!refs.editor.contains(cell)||lockPending)return;
  structuralEdit(()=>{
   if(action==='row-add'||action==='row-before'){
    if(body.rows.length>=100||tableCells()+row.cells.length>3000)throw Error(L('Достигнут предел таблицы','Table limit reached'));
    const next=document.createElement('tr');for(let i=0;i<row.cells.length;i++)next.appendChild(emptyCell());
    if(action==='row-before')row.before(next);else row.after(next);caretAt(next.cells[0]);
   }else if(action==='column-add'||action==='column-before'){
    if(row.cells.length>=10||tableCells()+body.rows.length>3000)throw Error(L('Достигнут предел таблицы','Table limit reached'));
    for(const tr of body.rows){const target=tr.cells[idx];if(action==='column-before')target.before(emptyCell());else target.after(emptyCell());}
    caretAt(row.cells[idx+(action==='column-before'?0:1)]);
   }else if(action==='delete-row'){
    if(body.rows.length<=1)throw Error(L('Используйте «Удалить таблицу»','Use Delete table'));
    const next=row.nextElementSibling||row.previousElementSibling;row.remove();caretAt(next.cells[Math.min(idx,next.cells.length-1)]);
   }else if(action==='delete-column'){
    if(row.cells.length<=1)throw Error(L('Используйте «Удалить таблицу»','Use Delete table'));
    for(const tr of body.rows)tr.cells[idx].remove();caretAt(row.cells[Math.min(idx,row.cells.length-1)]);
   }else if(action==='delete-table'){let next=table.nextElementSibling;if(!next){next=document.createElement('p');next.appendChild(document.createElement('br'));table.after(next);}table.remove();caretAt(next);}
  });
 }
 function tableKey(e){
   if(e.isComposing||editorFrozen())return;
   const r=cursorRange();
   if((e.key==='Delete'||e.key==='Backspace')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&r&&!r.collapsed){
    const parent=r.startContainer;
    const selected=r.startContainer===r.endContainer&&r.endOffset===r.startOffset+1&&parent.childNodes[r.startOffset]?.nodeName==='TABLE'?parent.childNodes[r.startOffset]:null;
    const table=selected||elementAt(r.commonAncestorContainer)?.closest('table');
    if(table&&refs.editor.contains(table)&&(selected||table.contains(r.startContainer)&&table.contains(r.endContainer)&&r.toString()===table.textContent)){
     e.preventDefault();e.stopPropagation();void tableAction('delete-table',undefined,undefined,table.querySelector('td'));return;
    }
   }
   if(e.key!=='Tab')return;
   const cell=elementAt(r?.startContainer)?.closest('td');if(!cell)return;
   e.preventDefault();const table=cell.closest('table'),cells=[...table.querySelectorAll('td')],next=cells[cells.indexOf(cell)+(e.shiftKey?-1:1)];
   if(next){caretAt(next);return;}
   // Leave the table at either boundary; navigation never adds data.
   const neighbor=e.shiftKey?table.previousElementSibling:table.nextElementSibling;
   if(neighbor&&neighbor.tagName!=='TABLE'){caretAt(neighbor,e.shiftKey);return;}
   structuralEdit(()=>{const p=document.createElement('p');p.appendChild(document.createElement('br'));if(e.shiftKey)table.before(p);else table.after(p);caretAt(p);});
  }
  const linkCandidate=raw=>window.NocturneContent.autoLinkCandidate(raw);
 function splitLinkToken(raw){
  let end=raw.replace(/[.,!?;:]+$/,'').length;
  for(const [a,b] of [['(',')'],['[',']']]){
   let excess=0;for(let i=0;i<end;i++){if(raw[i]===b)excess++;else if(raw[i]===a)excess--;}
   while(end>0&&raw[end-1]===b&&excess>0){end--;excess--;}
  }
  return [raw.slice(0,end),raw.slice(end)];
 }
 function clipboardMarkup(text,autoLink){
  const escape=window.NocturneContent.escapeText;
  return text.split('\n').map(line=>{
   if(!autoLink)return escape(line);
   return line.split(/(\s+)/u).map(token=>{
    if(token.length>8192)return escape(token);
    const [value,tail]=splitLinkToken(token),url=linkCandidate(value);
    return url?'<a href="'+escape(url).replace(/"/g,'&quot;')+'" target="_blank" rel="noopener noreferrer" data-auto-link="1">'+escape(value)+'</a>'+escape(tail):escape(token);
   }).join('');
  }).join('<br>');
 }
 function copyEditorText(event){
  const range=cursorRange();
  if(!range||range.collapsed||!event.clipboardData)return;
  if(event.type==='cut'&&(editorFrozen()||!state?.activeId)){event.preventDefault();return;}
  const content=document.createElement('div');content.appendChild(range.cloneContents());
  // Chromium uses P, DIV and BR for the same visual lines, depending on how text arrived.
  // Ordinary blocks contribute one boundary. A trailing BR in a block keeps the caret visible.
  const blocks=content.querySelectorAll('p,div');if(!blocks.length)return;
  const html=content.innerHTML;
  // Make an empty line measurable while reading the text, then remove the marker.
  const emptyLine='\u0000'+crypto.randomUUID()+'\u0000';
  for(const block of blocks){
   if(block.querySelector('p,div,ul,ol,table,blockquote,h1,h2,h3,h4,h5,h6'))continue;
   if(block.lastChild?.nodeName==='BR')block.lastChild.remove();
   const line=block.tagName==='P'?document.createElement('div'):block;
   if(!block.textContent&&!block.querySelector('br'))line.textContent=emptyLine;
   else if(line!==block)line.append(...block.childNodes);
   if(line!==block)block.replaceWith(line);
  }
  content.setAttribute('aria-hidden','true');
  content.style.cssText='position:fixed;top:0;left:-10000px;pointer-events:none;white-space:pre-wrap;width:max-content';
  document.body.appendChild(content);
  const text=content.innerText.replaceAll(emptyLine,'');
  content.remove();
  event.clipboardData.setData('text/plain',text);
  event.clipboardData.setData('text/html',html);
  event.preventDefault();
  if(event.type==='cut'){
   commitHistory();history?.resetCurrent(state.activeId,editSnapshot());
   document.execCommand('delete');
  }
 }
 function pasteEditorText(event){
  event.preventDefault();
  if(editorFrozen())return;
  const text=(event.clipboardData?.getData('text/plain')||'').replace(/\r\n?/g,'\n');
  if(!text)return;
  commitHistory();
  if(state?.activeId)history?.resetCurrent(state.activeId,editSnapshot());
  const range=cursorRange(),inLink=range&&elementAt(range.startContainer)?.closest('a');
  if(range&&!inLink&&text.length<=100000&&(settings.autoLink||text.includes('\n')))document.execCommand('insertHTML',false,clipboardMarkup(text,settings.autoLink));
  else document.execCommand('insertText',false,text);
 }
 let linkTimer=null;
 const automaticLinks=new WeakSet();
 const isAutomaticLink=anchor=>!!anchor&&(automaticLinks.has(anchor)||anchor.getAttribute('data-auto-link')==='1');
 function linkAtCaret(){
  if(!settings.autoLink||!isV3()||editorFrozen())return false;
  const r=cursorRange();if(!r?.collapsed||r.startContainer.nodeType!==3)return false;
  const node=r.startContainer,offset=r.startOffset,anchor=node.parentElement.closest('a');
  if(anchor){
   if(!isAutomaticLink(anchor)||anchor.childNodes.length!==1)return false;
   const text=node.data,match=/^(\S+)([\s\S]*)$/u.exec(text),[token,tail]=splitLinkToken(match?.[1]||''),url=linkCandidate(token);
   if(!url){anchor.replaceWith(node);window.getSelection().collapse(node,Math.min(offset,node.length));return true;}
   const suffix=tail+(match?.[2]||'');let changed=anchor.getAttribute('href')!==url;
   if(changed)anchor.setAttribute('href',url);
   if(suffix){const after=node.splitText(token.length);anchor.after(after);window.getSelection().collapse(offset>token.length?after:node,offset>token.length?offset-token.length:offset);changed=true;}
   return changed;
  }
  // Chromium can place typing at the end of a link in a neighboring text node.
  // Extend only an adjacent automatic link, never a manually authored link.
  const previous=node.previousSibling;
  if(previous?.nodeType===1&&previous.tagName==='A'&&isAutomaticLink(previous)&&previous.childNodes.length===1&&previous.firstChild.nodeType===3&&offset>0&&offset<=8194&&(offset===node.length||/\s/u.test(node.data[offset]))){
   const prefix=node.data.slice(0,offset),match=/^(\S+)(\s*)$/u.exec(prefix);
   if(match){const before=previous.textContent,[token,tail]=splitLinkToken(before+match[1]),url=linkCandidate(token);
    if(url&&token.startsWith(before)&&token.length>before.length){const added=token.length-before.length;previous.firstChild.appendData(node.data.slice(0,added));previous.setAttribute('href',url);node.deleteData(0,added);window.getSelection().collapse(tail||match[2]?node:previous.firstChild,tail||match[2]?offset-added:previous.firstChild.length);return true;}
   }
  }
  if(offset<node.length&&!/\s/u.test(node.data[offset]))return false;
  const start=Math.max(0,offset-8194),prefix=node.data.slice(start,offset),m=/(\S+)(\s*)$/u.exec(prefix);
  if(!m||start>0&&m.index===0&&!/\s/u.test(node.data[start-1]))return false;
  const [token,tail]=splitLinkToken(m[1]),url=linkCandidate(token);if(!url)return false;
  const begin=offset-m[0].length,after=node.splitText(begin+token.length),word=node.splitText(begin),a=document.createElement('a');
  a.setAttribute('href',url);a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('data-auto-link','1');word.before(a);a.appendChild(word);automaticLinks.add(a);
  const suffixLength=tail.length+m[2].length;
  window.getSelection().collapse(suffixLength?after:word,suffixLength||word.length);return true;
 }
 function autoLinkInput(e){
  clearTimeout(linkTimer);
  if(!settings.autoLink||e.isComposing)return;
  if(e.inputType==='insertText'||e.inputType==='insertCompositionText'||e.inputType==='deleteContentBackward'||e.inputType==='deleteContentForward'){
   const r=cursorRange();
   if(/\s/u.test(e.data||'')||isAutomaticLink(elementAt(r?.startContainer)?.closest('a'))){linkAtCaret();return;}
   const id=state?.activeId;
   linkTimer=setTimeout(()=>{if(state?.activeId===id&&document.activeElement===refs.editor&&linkAtCaret()){queueSave();countV3();if(searchOpen)refreshSearchMatches();}},350);
  }
 }
 function clearEmptyLineFormatting(){
  const r=cursorRange();if(!r?.collapsed)return;
  const block=elementAt(r.startContainer)?.closest('p,div,li,h1,h2,h3,h4,h5,h6,blockquote');
  if(!block||block===refs.editor||!refs.editor.contains(block)||block.textContent.trim()||block.querySelector('ul,ol,table'))return;
  if(/^H[1-6]$/.test(block.tagName)){const p=document.createElement('p');p.appendChild(document.createElement('br'));block.replaceWith(p);caretAt(p);}
  else{block.removeAttribute('style');block.replaceChildren(document.createElement('br'));caretAt(block);}
 }
 function plainParagraphKey(e){
  if(e.key!=='Enter'||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||editorFrozen())return;
  clearTimeout(linkTimer);if(linkAtCaret())queueSave();
  const r=cursorRange();if(!r?.collapsed)return;
  const block=topEditorBlock(r.startContainer);
  if(!block||!['P','DIV','H1','H2','H3','H4','H5','H6','BLOCKQUOTE'].includes(block.tagName)||block.querySelector('ul,ol,table'))return;
  const tail=document.createRange();tail.selectNodeContents(block);tail.setStart(r.startContainer,r.startOffset);
  if(tail.toString().length)return;
  e.preventDefault();structuralEdit(()=>{const next=document.createElement('p');next.appendChild(document.createElement('br'));block.after(next);caretAt(next);});
 }
 function bindV3Editor(){
  const tool=(id,format,ru,en,glyph,anchor)=>{
   const button=document.createElement('button');button.type='button';button.id=id;button.dataset.format=format;
   button.dataset.i18nTitleRu=ru;button.dataset.i18nTitleEn=en;
   button.title=L(ru,en);button.setAttribute('aria-label',button.title);
   button.innerHTML=glyph;anchor.after(button);return button;
  };
  const checklist=tool('v3-checklist','v3-checklist','Чек-лист','Checklist',
   '<svg viewBox="0 0 24 24"><path d="M3 6l2.5 2.5L10 4M13 6h8M13 17h8"/><rect x="3" y="14" width="6" height="6" rx="1.5"/></svg>',
   refs.toolbar.querySelector('[data-format="insertOrderedList"]'));
  const tableGlyph='<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9.5h18m-18 5h18M9 4.5v15m6-15v15"/></svg>';
  tool('v3-table-toolbar','v3-table','Таблица','Table',tableGlyph,checklist);
  tool('v3-marker-button','v3-marker','Маркер','Highlighter',
   '<svg viewBox="0 0 24 24"><g transform="rotate(42 12 12)"><rect x="7.5" y="2.7" width="9" height="12" rx="1.8"/><path d="M7.5 6.5h9m-7 8.2v2.5l.8 3.8 4.2-1.6v-4.7"/></g></svg>',
   $('#color-button'));
  const panel=document.createElement('div');panel.id='v3-marker';panel.className='glass-popover v3-marker';panel.hidden=true;refs.win.appendChild(panel);panel.addEventListener('pointerdown',e=>e.preventDefault());
  refs.editor.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&!e.defaultPrevented&&linkAtCaret())queueSave();checklistKey(e);if(!e.defaultPrevented)tableKey(e);if(!e.defaultPrevented)plainParagraphKey(e);});
  refs.editor.addEventListener('pointerdown',e=>{const li=e.target.closest('ul[data-checklist="1"]>li');if(li&&e.button===0){const b=li.getBoundingClientRect();if(e.clientX<=b.left+22&&e.clientX>=b.left-2){e.preventDefault();toggleCheck(li);}}});
  api.onStructureAction?.(({action,x,y})=>void (action==='checklist'?toggleChecklist():tableAction(action,x,y)));
 }

 function restoreRange(){if(!preservedRange)return;const sel=window.getSelection();sel.removeAllRanges();sel.addRange(preservedRange);refs.editor.focus({preventScroll:true})}
 function editorCommand(command,value=null){
  if(editorFrozen())return false;
  commitHistory();if(state?.activeId)history?.resetCurrent(state.activeId,editSnapshot());
  const result=document.execCommand(command,false,value);
  queueSave();return result;
 }
 function selectWholeTable(table){
  if(!table||!refs.editor.contains(table))return;
  refs.editor.focus({preventScroll:true});const range=document.createRange();range.selectNode(table);
  const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);preservedRange=range.cloneRange();
 }
 function showTableControls(cell,x,y){
  if(!cell||!refs.editor.contains(cell))return;
  const menu=$('#v3-menu');closeMenus();menu.replaceChildren();
  const root=refs.win.getBoundingClientRect(),anchor=$('#v3-table-toolbar').getBoundingClientRect();
  const run=action=>{menu.hidden=true;void tableAction(action,undefined,undefined,cell);};
  for(const [ru,en,actions] of [['Строки','Rows',[['row-before','Выше','Above','Добавить строку выше','Add row above'],['row-add','Ниже','Below','Добавить строку ниже','Add row below'],['delete-row','Удалить','Delete','Удалить строку','Delete row']]],['Столбцы','Columns',[['column-before','Слева','Left','Добавить столбец слева','Add column left'],['column-add','Справа','Right','Добавить столбец справа','Add column right'],['delete-column','Удалить','Delete','Удалить столбец','Delete column']]]]){const group=document.createElement('div');group.className='v3-table-command-group';const label=document.createElement('span');label.textContent=L(ru,en);group.appendChild(label);for(const [action,shortRu,shortEn,fullRu,fullEn] of actions){const b=buttonV3(group,L(shortRu,shortEn),()=>run(action));b.title=L(fullRu,fullEn);b.setAttribute('aria-label',b.title);if(action.startsWith('delete'))b.classList.add('danger');}menu.appendChild(group);}const actions=document.createElement('div');actions.className='v3-table-actions';menu.appendChild(actions);
  const select=buttonV3(actions,L('Выделить','Select'),()=>{menu.hidden=true;selectWholeTable(cell.closest('table'));});select.title=L('Выделить таблицу','Select table');select.setAttribute('aria-label',select.title);
  const remove=buttonV3(actions,L('Удалить','Delete'),()=>run('delete-table'));remove.classList.add('danger');remove.title=L('Удалить таблицу','Delete table');remove.setAttribute('aria-label',remove.title);
  menu.hidden=false;const left=Number.isFinite(x)?x-root.left:anchor.right-root.left-menu.offsetWidth;
  const top=Number.isFinite(y)?y-root.top:anchor.bottom-root.top+7;
  menu.style.maxHeight=Math.max(60,root.height-12)+'px';menu.style.overflowY='auto';
  menu.style.left=Math.max(6,Math.min(left,root.width-menu.offsetWidth-6))+'px';
  menu.style.top=Math.max(6,Math.min(top,root.height-menu.offsetHeight-6))+'px';
 }
 async function formatAction(cmd){
  if(editorFrozen())return;
  if(cmd==='v3-checklist'){toggleChecklist();return;}if(cmd==='v3-marker'){markerMenu();return;}if(cmd==='v3-table'){restoreRange();const cell=elementAt(cursorRange()?.startContainer)?.closest('td');if(cell)showTableControls(cell);else await tableAction('insert');return;}
  if(cmd==='color'||cmd==='heading'){
   const pop=cmd==='color'?refs.colorPopover:refs.headingPopover;
   const other=cmd==='color'?refs.headingPopover:refs.colorPopover;
   const button=cmd==='color'?$('#color-button'):$('#heading-toggle');
   const wasOpen=!pop.hidden;
   other.hidden=true;
   pop.hidden=wasOpen;
   if(wasOpen)return;
   if(cmd==='color')updateTextColorSwatches();
   const appRect=refs.win.getBoundingClientRect(),b=button.getBoundingClientRect();
   const popWidth=pop.offsetWidth||(cmd==='color'?224:210);
   const x=Math.max(12,Math.min(b.left-appRect.left-(cmd==='color'?110:35),appRect.width-popWidth-12));
   let top=b.bottom-appRect.top+10;
   pop.style.maxHeight=Math.max(48,appRect.height-top-12)+'px';pop.style.overflowY='auto';
   pop.style.left=Math.round(x)+'px';pop.style.top=Math.max(8,Math.round(top))+'px';
   $('#heading-toggle').setAttribute('aria-expanded',String(cmd==='heading'&&!pop.hidden));
   return;
  }
  if(cmd==='link'){
   const s=window.getSelection()?.toString()||'';
   const url=await dialogBox({title:'Добавить ссылку',message:t(s?'Ссылка для выделенного текста:':'Введите адрес ссылки:'),input:'https://',confirm:'Добавить'});
   if(!url)return;
   if(!/^(https?:\/\/|mailto:)/i.test(url)){toast('Нужна ссылка с https://, http:// или mailto:');return}
   restoreRange();editorCommand('createLink',url);setTimeout(adjustToolbar,15);return;
  }
  restoreRange();
  try {
   editorCommand(cmd);requestAnimationFrame(adjustToolbar);
  }catch(e){report(e)}
 }
 async function askDraftDecision({token}){
  const ownsOperation=!projectOperation;
  let choice='cancel';
  if(ownsOperation){commitHistory();projectOperation=true;updateProtectionUI();}
  try{
   if(!refs.dialog.hidden||!await flush())return;
   closeMenus();refs.dialog.classList.add('draft-open');
   let decision;
   try{decision=await dialogBox({title:'Сохранить проект?',message:t('Проект не сохранен. При закрытии несохраненные данные будут потеряны'),confirm:'Сохранить',discard:true});}
   finally{refs.dialog.classList.remove('draft-open');}
   if(decision==='discard'){choice='discard';return;}
   if(!decision)return;
   if(state?.locked){const boot=await api.bootstrap();if(!await completeOpen(boot.pendingOpen))return;}
   const saved=await api.saveAsProject();
   if(saved?.notes&&!saved.isDraft){syncProject(saved,true);choice='save';}
  }catch(e){report(e);}
  finally{
   try{await api.respondDraft({token,choice});}catch(e){report(e);}
   if(ownsOperation){projectOperation=false;updateProtectionUI();void drainExternal();}
  }
 }
 function dialogBox({title,message='',input,confirm='Готово',hideCancel=false,optionsHtml='',discard=false}){
  refs.dialogHeading.textContent=t(title);refs.dialogMessage.textContent=message;
  refs.dialogInput.hidden=input===undefined;refs.dialogInput.value=input??'';
  refs.dialogOptions.hidden=!optionsHtml;refs.dialogOptions.innerHTML=optionsHtml;localizeTree(refs.dialogOptions);
  refs.dialogCancel.hidden=hideCancel;refs.dialogConfirm.textContent=t(confirm);
  $('#dialog-discard')?.remove();
  if(discard){const button=document.createElement('button');button.type='button';button.id='dialog-discard';button.textContent=t('Не сохранять');button.addEventListener('click',()=>resolveDialog('discard'));refs.dialogConfirm.before(button);}
  refs.dialog.hidden=false;
  return new Promise(resolve=>{dialogResolve=resolve;requestAnimationFrame(()=>{(input===undefined?refs.dialogConfirm:refs.dialogInput).focus();if(input!==undefined)refs.dialogInput.select()})});
 }
 function resolveDialog(ok){
  if(refs.dialog.hidden)return;
  let value=ok==='discard'&&refs.dialog.classList.contains('draft-open')?'discard':ok?(refs.dialogInput.hidden?true:refs.dialogInput.value):null;
  if(refs.dialog.dataset.passwordMode){
   const fields=[...refs.dialogOptions.querySelectorAll('[data-password]')];
   if(ok){
    value=Object.fromEntries(fields.map(el=>[el.dataset.password,el.value]));
    let message='';
    if(fields.some(el=>!el.value))message='Введите пароль';
    else if(value.password&&[...value.password].length<8)message='Не менее 8 символов';
    else if(value.password!==undefined&&value.password!==value.repeat)message='Пароли не совпадают';
    if(message){const e=refs.dialogOptions.querySelector('.password-error');e.textContent=t(message);e.hidden=false;return;}
   }
   fields.forEach(el=>{el.value='';el.type='password';});
  }
  const cb=dialogResolve;dialogResolve=null;refs.dialog.hidden=true;$('#dialog-discard')?.remove();if(cb)cb(value);
  queueMicrotask(()=>{if(autoRequest)void drainAutoLock();else void drainExternal();});
 }
 function customSelect(id,selected,items){
  const current=items.find(([value])=>String(value)===String(selected))||items[0];
  return `<div class="glass-select" data-select="${id}">
   <button type="button" class="glass-select-trigger" data-select-trigger="${id}" aria-haspopup="listbox" aria-expanded="false"><span class="selected-label">${current[1]}</span><svg><use href="#i-chevron-down"/></svg></button>
   <div class="glass-select-list" role="listbox" hidden>${items.map(([value,label])=>`<button type="button" role="option" data-select-option="${id}" data-value="${value}" aria-selected="${String(value)===String(selected)}">${label}</button>`).join('')}</div>
   <input type="hidden" id="${id}" value="${selected}">
  </div>`;
 }
 function settingsControlEvents(){
  refs.dialogOptions.addEventListener('click',e=>{
   const trigger=e.target.closest('[data-select-trigger]');
   if(trigger){
    const root=trigger.closest('.glass-select'),list=root.querySelector('.glass-select-list'),wasOpen=!list.hidden;
    closeGlassOptions();
    list.hidden=wasOpen;trigger.setAttribute('aria-expanded',String(!wasOpen));
    if(!wasOpen)showGlassOptions(list);
    return;
   }
   const option=e.target.closest('[data-select-option]');
   if(option){
    const root=option.closest('.glass-select'),input=root.querySelector('input');setGlassSelect(input,option.dataset.value);
    closeGlassOptions(true);input.dispatchEvent(new Event('change',{bubbles:true}));return;
   }
   if(!e.target.closest('.glass-select'))closeGlassOptions();
   const step=e.target.closest('[data-font-step]');
   if(step){const input=$('#'+step.dataset.target);input.value=Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value)+Number(step.dataset.fontStep)*Number(input.step)));input.dispatchEvent(new Event('input',{bubbles:true}));return;}
  });
  refs.dialogOptions.addEventListener('input',e=>{if(e.target.matches('input[type=range]')){const readout=$('#'+e.target.id+'-value');if(readout)readout.textContent=rangeReadout(e.target.id,e.target.value);if(e.target.id==='setting-autosave')e.target.setAttribute('aria-valuetext',rangeReadout(e.target.id,e.target.value));}});
 }
 function rangeReadout(id,value){
  if(id==='setting-line')return Number(value).toFixed(2);
  if(id==='setting-backup-hours'){const hours=BACKUP_INTERVALS[Number(value)]||24;return hours>=24?hours/24+' '+L('дн.','d'):hours+' '+L('ч','h');}
  if(id==='setting-backup-count')return String(value);
  if(id==='setting-autosave'||id==='setting-idle-minutes')return value+' '+t('мин');
  return value+' px';
 }
 async function settingsDialog(startTab='editor',draft=null){
  const cfg=draft||settings;let pendingAction=null,activeTab=startTab;
  const range=(id,label,_desc,min,max,step,value)=>`<div class="setting-row font-setting"><span class="setting-copy"><strong>${label}</strong></span><div class="font-controls"><button type="button" class="font-step" data-target="${id}" data-font-step="-1" aria-label="${L('Уменьшить: ','Decrease: ')+label}"><svg><use href="#i-minus"/></svg></button><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label}"><button type="button" class="font-step" data-target="${id}" data-font-step="1" aria-label="${L('Увеличить: ','Increase: ')+label}"><svg><use href="#i-plus"/></svg></button><span class="font-readout" id="${id}-value">${rangeReadout(id,value)}</span></div></div>`;
  const language=customSelect('setting-language',cfg.language,[['en',L('Английский','English')],['ru',L('Русский','Russian')]]);
  const font=customSelect('setting-editor-font',cfg.editorFont,Object.entries(EDITOR_FONTS).map(([key,value])=>[key,value.label]));
  const delay=range('setting-autosave',L('Автосохранение','Autosave'),L('Пауза после последнего ввода','Delay after last edit'),1,20,1,cfg.autosaveMs/60000);
  const check=(id,ru,en,enabled)=>'<div class="setting-row"><label class="setting-copy" for="'+id+'"><strong>'+L(ru,en)+'</strong></label><input id="'+id+'" type="checkbox" '+(enabled?'checked':'')+'></div>';
  const html=`
   <nav class="v3-tabs" role="tablist">${[['editor',L('Редактор','Editor')],['saving',L('Сохранение','Saving')],['security',L('Безопасность','Security')],['application',L('Приложение','Application')]].map(([id,label])=>'<button type="button" role="tab" data-tab="'+id+'" aria-selected="'+(id===startTab)+'">'+label+'</button>').join('')}</nav>
   <section class="settings-group" data-v3-tab="editor"><div class="settings-caption">${L('Редактор','Editor')}</div>
    <div class="setting-row editor-font-setting"><span class="setting-copy"><strong>${L('Шрифт редактора','Editor font')}</strong></span>${font}</div>
    ${range('setting-title-size',L('Размер заголовка','Title size'),L('От 15 до 35 пикселей','15–35 pixels'),15,35,1,cfg.titleSize)}
    ${range('setting-font',L('Размер текста','Text size'),L('От 10 до 35 пикселей','10–35 pixels'),10,35,1,cfg.fontSize)}
    ${range('setting-line',L('Межстрочный интервал','Line spacing'),L('От 1.00 до 2.00','1.00–2.00'),1,2,.1,cfg.lineHeight)}
    <div class="setting-row"><span class="setting-copy"><strong>${L('Панель форматирования','Formatting toolbar')}</strong></span><input id="setting-toolbar" type="checkbox" aria-label="${L('Панель форматирования','Formatting toolbar')}" ${cfg.formatToolbarEnabled?'checked':''}></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Автоматические ссылки','Automatic links')}</strong></span><input id="setting-autolink" type="checkbox" ${cfg.autoLink?'checked':''}></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Счетчик слов и символов','Word and character count')}</strong></span><input id="setting-count" type="checkbox" ${cfg.wordCount?'checked':''}></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Индикаторы сохранения','Save indicators')}</strong></span><input id="setting-indicators" type="checkbox" aria-label="${L('Индикаторы сохранения','Save indicators')}" ${cfg.saveIndicatorsEnabled?'checked':''}></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Проверка орфографии','Spell check')}</strong></span><input id="setting-spellcheck" type="checkbox" aria-label="${L('Проверка орфографии','Spell check')}" ${cfg.spellcheckEnabled?'checked':''}></div>
    ${check('setting-show-title','Заголовок заметки','Note title',cfg.showNoteTitle)}
    ${api.listAttachments?check('setting-attachments','Кнопка вложений','Attachment button',cfg.attachmentButton!==false):''}
   </section>
   <section class="settings-group" data-v3-tab="saving"><div class="settings-caption">${L('Сохранение','Saving')}</div>
    ${check('setting-backup','Автоматически создавать копии','Create backups automatically',cfg.backupEnabled)}
    ${range('setting-backup-hours',L('Период копирования','Backup interval'),'',0,BACKUP_INTERVALS.length-1,1,BACKUP_INTERVALS.indexOf(cfg.backupHours))}
    ${range('setting-backup-count',L('Количество копий','Number of copies'),'',1,30,1,cfg.backupRetention)}
        ${check('setting-backup-changed','Только при изменении проекта','Only when the project changes',cfg.backupChangedOnly)}
        <div class="setting-row"><span class="setting-copy"><strong>${L('Каталог копий','Backup folder')}</strong></span><button type="button" id="setting-backup-dir">${L('Выбрать…','Choose…')}</button></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Создать копию сейчас','Create a backup now')}</strong></span><button type="button" data-settings-action="backup" ${isV3()&&api.isDesktop?'':'disabled'}>${L('Создать','Create')}</button></div>
    <div class="v3-section-divider" aria-hidden="true"></div>
    ${delay}
    ${check('setting-restore','Восстанавливать последний проект','Restore last project',cfg.restoreLastProject)}
   </section>
   <section class="settings-group" data-v3-tab="security"><div class="settings-caption">${L('Безопасность','Security')}</div>
    ${check('setting-idle-lock','Блокировка при бездействии','Lock on idle',cfg.idleLock)}
    ${check('setting-lock-screen','Блокировка при Win+L','Lock with Windows',cfg.lockScreen)}
    ${range('setting-idle-minutes',L('Время бездействия Windows','Windows idle time'),'',1,60,1,cfg.idleMinutes)}
    <div class="v3-section-divider" aria-hidden="true"></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Защита проекта','Project protection')}</strong></span><span class="v3-setting-help">${state?.locked?L('Заблокирован','Locked'):state?.encrypted?L('Защищен','Protected'):L('Без пароля','No password')}</span></div>
    <div class="v3-password-actions">${[['protect',L('Установить пароль','Set password'),!state?.encrypted],['change',L('Изменить пароль','Change password'),!!state?.encrypted],['remove',L('Удалить пароль','Remove password'),!!state?.encrypted]].map(([action,label,enabled])=>'<button type="button" class="v3-action" data-settings-action="'+action+'" '+(enabled&&isV3()&&api.isDesktop?'':'disabled')+'>'+label+'</button>').join('')}</div>
   </section>
   <section class="settings-group" data-v3-tab="application"><div class="settings-caption">${L('Приложение','Application')}</div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Тема','Theme')}</strong></span>${customSelect('setting-theme',cfg.theme,[['dark',L('Темная','Dark')],['light',L('Светлая','Light')]])}</div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Язык приложения','Application language')}</strong></span>${language}</div>
    ${check('setting-folder-counts','Показывать число заметок в папках','Show note counts in folders',cfg.showFolderCounts)}
    <div class="v3-section-divider" aria-hidden="true"></div>
    ${check('setting-show-shortcut','Горячая клавиша показа и скрытия окна','Shortcut to show and hide the window',cfg.showShortcut)}
    <div class="setting-row"><span class="setting-copy"><strong>${L('Комбинация','Shortcut')}</strong></span><input id="setting-show-key" type="text" maxlength="32" value="${cfg.showAccelerator}"></div>
    ${check('setting-capture-shortcut','Горячая клавиша быстрой заметки','Quick Capture shortcut',cfg.captureShortcut)}
    <div class="setting-row"><span class="setting-copy"><strong>${L('Комбинация','Shortcut')}</strong></span><input id="setting-capture-key" type="text" maxlength="32" value="${cfg.captureAccelerator}"></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Сворачивать в трей при закрытии','Minimize to tray on close')}</strong></span><input id="setting-tray" type="checkbox" aria-label="${L('Сворачивать в трей при закрытии','Minimize to tray on close')}" ${cfg.minimizeToTray?'checked':''} ${api.isDesktop?'':'disabled'}></div>
    <div class="v3-section-divider" aria-hidden="true"></div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Проверять обновления','Check for updates')}</strong></span>${customSelect('setting-update',cfg.updateMode,[['off',L('Вручную','Manual')],['launch',L('При запуске','On launch')],['daily',L('Ежедневно','Daily')]])}</div>
    <div class="setting-row"><span class="setting-copy"><strong>${L('Проверить сейчас','Check now')}</strong></span><button type="button" data-settings-action="update" ${api.isDesktop?'':'disabled'}>${L('Проверить','Check')}</button></div>
   </section>`;
  const originalTheme=settings.theme;
  refs.dialog.classList.add('settings-open','v3-tabbed-settings');
  try{
   const dialog=dialogBox({title:'Настройки',confirm:'Сохранить',optionsHtml:html});
   const selectTab=id=>{activeTab=id;refs.dialogOptions.querySelectorAll('[data-v3-tab]').forEach(el=>el.hidden=el.dataset.v3Tab!==id);refs.dialogOptions.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-selected',String(el.dataset.tab===id)));};
   $('#setting-backup-dir').addEventListener('click',async()=>{try{const dir=await api.backupDirectory();if(dir)$('#setting-backup-dir').textContent=L('Выбран','Selected');}catch(e){report(e);}});
   selectTab(startTab);document.body.classList.toggle('light',cfg.theme==='light');refs.dialogOptions.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>selectTab(b.dataset.tab)));
   refs.dialogOptions.querySelectorAll('[data-select-option="setting-theme"]').forEach(b=>b.addEventListener('click',()=>document.body.classList.toggle('light',b.dataset.value==='light')));
   $('#setting-autosave').setAttribute('aria-valuetext',rangeReadout('setting-autosave',$('#setting-autosave').value));
   for(const id of ['setting-show-key','setting-capture-key']){
    const field=$('#'+id);field.readOnly=true;field.title=L('Нажмите нужную комбинацию','Press the desired shortcut');
    field.previousElementSibling.querySelector('strong').textContent=field.title;
    field.setAttribute('aria-label',field.title);
    field.addEventListener('keydown',e=>{if(e.key==='Tab'||e.key==='Escape')return;e.preventDefault();e.stopPropagation();if(e.metaKey||e.getModifierState('AltGraph')||!/^Key[A-Z]$|^Digit[0-9]$/.test(e.code)||!(e.ctrlKey||e.altKey||e.shiftKey))return;field.value=[e.ctrlKey?'Ctrl':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',e.code.slice(-1)].filter(Boolean).join('+');});
   }
   const readSettings=()=>({
    language:$('#setting-language').value,theme:$('#setting-theme').value,
    minimizeToTray:$('#setting-tray').checked,showFolderCounts:$('#setting-folder-counts').checked,
    editorFont:$('#setting-editor-font').value,fontSize:Number($('#setting-font').value),
    titleSize:Number($('#setting-title-size').value),lineHeight:Number($('#setting-line').value),
    sidebarWidth:settings.sidebarWidth,formatToolbarEnabled:$('#setting-toolbar').checked,
    saveIndicatorsEnabled:$('#setting-indicators').checked,spellcheckEnabled:$('#setting-spellcheck').checked,
    wordCount:$('#setting-count').checked,showNoteTitle:$('#setting-show-title').checked,autoLink:$('#setting-autolink').checked,
    attachmentButton:$('#setting-attachments')?.checked??true,
    autosaveMs:Number($('#setting-autosave').value)*60000,restoreLastProject:$('#setting-restore').checked,
    idleLock:$('#setting-idle-lock').checked,idleMinutes:Number($('#setting-idle-minutes').value),
    lockScreen:$('#setting-lock-screen').checked,showShortcut:$('#setting-show-shortcut').checked,
    showAccelerator:$('#setting-show-key').value.trim(),captureShortcut:$('#setting-capture-shortcut').checked,
    captureAccelerator:$('#setting-capture-key').value.trim(),backupEnabled:$('#setting-backup').checked,
    backupHours:BACKUP_INTERVALS[Number($('#setting-backup-hours').value)],
    backupRetention:Number($('#setting-backup-count').value),backupChangedOnly:$('#setting-backup-changed').checked,
    updateMode:$('#setting-update').value
   });
   refs.dialogOptions.querySelectorAll('[data-settings-action]').forEach(button=>button.addEventListener('click',()=>{pendingAction={kind:button.dataset.settingsAction,tab:activeTab,draft:readSettings()};resolveDialog(false);}));
   const accepted=await dialog;
   if(accepted){
   const next=readSettings();
   const previousLanguage=settings.language;
   const previousFolderCounts=settings.showFolderCounts;
   settings={...DEFAULT_SETTINGS,...await api.updateSettings(next)};
   applySettings();
   if(previousLanguage!==settings.language)applyLanguage();
   else if(previousFolderCounts!==settings.showFolderCounts)renderList();
   if(saveTimer){clearTimeout(saveTimer);saveTimer=setTimeout(()=>void persistActive(),settings.autosaveMs)}
   toast('Настройки сохранены',{bottom:true});
   }
  }catch(e){report(e)}finally{refs.dialog.classList.remove('settings-open','v3-tabbed-settings');document.body.classList.toggle('light',(settings.theme||originalTheme)==='light');}
  if(pendingAction&&!autoRequest&&!lockPending){
   const {kind,tab,draft:values}=pendingAction;
   if(kind==='backup')await backupAction(true);else if(kind==='update')await updateAction();else await protectionAction(kind);
   if(!autoRequest&&!lockPending&&refs.dialog.hidden)await settingsDialog(tab,values);
  }
 }
 function fillFormatPopovers(){
  const titles=[['p','Обычный текст','Aa'],['h1','Заголовок 1','H1'],['h2','Заголовок 2','H2'],['h3','Заголовок 3','H3'],['h4','Заголовок 4','H4'],['h5','Заголовок 5','H5']];
  refs.headingPopover.innerHTML='<div class="popover-caption">Стиль текста</div>'+titles.map(([tag,label,icon])=>`<button class="heading-option" type="button" data-heading="${tag}" role="option"><span class="heading-sample heading-${tag}">${icon}</span><span>${label}</span></button>`).join('');
  const palette=['#efefef','#c5c5c9','#9d9da5','#66666e','#343439','#f4d9dd','#eaa4b1','#da798c','#c45169','#893447','#f7dfcc','#edb794','#dc976b','#b87750','#76513c','#f8efc3','#e9d887','#c6bb69','#948b4b','#67633c','#d4e9d6','#a6d0b2','#7db993','#548968','#365b49','#d4e6f4','#a9cde9','#83a9d9','#597bb0','#394d78','#e0d6f4','#c2abeb','#aa8bd6','#8563b4','#5b437a'];
  const grid=$('#color-grid');grid.innerHTML=palette.map((c,i)=>`<button type="button" class="palette-swatch" data-color="${c}" style="--swatch:${c}" aria-label="Цвет ${i+1}" title="${c}"></button>`).join('');
  localizeTree(refs.headingPopover);localizeTree(grid);
 }
 function updateTextColorSwatches(){
  const range=cursorRange()||preservedRange,pieces=range?selectedTextPieces(range):[];
  const first=pieces[0]?inlineColor(pieces[0].node,'color'):null;
  const uniform=first!==null&&pieces.every(({node})=>inlineColor(node,'color')===first);
  const themeColor=settings.theme==='light'?'#343439':'#c5c5c9';
  for(const button of refs.colorPopover.querySelectorAll('[data-color]')){
   const isThemeColor=button.dataset.color===themeColor,color=window.NocturneContent.safeColor(button.dataset.color);
   button.toggleAttribute('data-theme-color',isThemeColor);
   button.setAttribute('aria-pressed',String(uniform&&(first===color||isThemeColor&&first==='')));
  }
 }
 const SIDEBAR_MIN=120,EDITOR_MIN=440;
 function sidebarMaximum(){return Math.max(SIDEBAR_MIN,Math.floor(refs.win.querySelector('.workarea').clientWidth-EDITOR_MIN));}
 function syncSidebarWidth(){refs.win.style.setProperty('--sidebar-w',Math.min(sidebarMaximum(),Math.max(searchOpen?220:SIDEBAR_MIN,Math.round(settings.sidebarWidth||240)))+'px');}
 function resizeSidebar(){
  const handle=refs.resizer;
  const setWidth=(value,persist=false)=>{
   settings.sidebarWidth=Math.min(sidebarMaximum(),Math.max(SIDEBAR_MIN,Math.round(value)));
   syncSidebarWidth();
   if(persist)void api.updateSettings({sidebarWidth:settings.sidebarWidth}).then(data=>{settings={...settings,...data}}).catch(report);
  };
  let activePointer=null, resizeLeft=0, pendingWidth=null, resizeFrame=0;
  const flushResize=()=>{
   resizeFrame=0;
   if(pendingWidth===null)return;
   setWidth(pendingWidth);
   pendingWidth=null;
  };
  handle.addEventListener('pointerdown',e=>{
   if(e.button!==0||activePointer!==null||refs.sidebar.classList.contains('collapsed'))return;
   e.preventDefault();activePointer=e.pointerId;resizeLeft=refs.win.getBoundingClientRect().left;
   handle.setPointerCapture(e.pointerId);
   document.body.classList.add('sidebar-resizing');
  });
  handle.addEventListener('pointermove',e=>{
   if(activePointer!==e.pointerId)return;
   pendingWidth=e.clientX-resizeLeft;
   if(!resizeFrame)resizeFrame=requestAnimationFrame(flushResize);
  });
  const stop=e=>{
   if(activePointer!==e.pointerId)return;
   if(resizeFrame){cancelAnimationFrame(resizeFrame);resizeFrame=0;}
   if(pendingWidth!==null){setWidth(pendingWidth);pendingWidth=null;}
   activePointer=null;document.body.classList.remove('sidebar-resizing');setWidth(settings.sidebarWidth,true);
  };
  for(const event of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(event,stop);
  handle.addEventListener('keydown',e=>{
   if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
   e.preventDefault();setWidth(settings.sidebarWidth+(e.key==='ArrowRight'?10:-10),true);
  });
 }
 function onKey(e){
  const ctrl=e.ctrlKey||e.metaKey, shift=e.shiftKey;
  if(e.key==='Escape'){
   if(!refs.dialog.hidden){if(!closeGlassOptions(true))resolveDialog(false);e.preventDefault();return;}
   if(attachmentOpen){closeAttachmentPanel(true);e.preventDefault();return;}
   if(searchOpen){e.preventDefault();closeSearch();return;}
   if(focusMode){e.preventDefault();toggleFocus(false);return;}
   closeMenus();return;
  }
  if(!refs.dialog.hidden||e.isComposing)return;
  if(api.isDesktop&&ctrl&&shift&&e.code==='KeyL'){e.preventDefault();if(!e.repeat)void toggleProjectLock();return;}
  if(projectOperation){if(e.ctrlKey||e.metaKey||e.key==='F2')e.preventDefault();return;}
  if(ctrl&&!shift&&!e.altKey&&e.code==='Comma'){e.preventDefault();if(!e.repeat)void doAction('settings');return;}
  if(e.key==='F11'){e.preventDefault();toggleFocus();return;}
  if(api.isDesktop&&ctrl&&shift&&e.code==='KeyT'){e.preventDefault();void toggleTop();return;}
  if(ctrl&&(e.code==='KeyZ'||e.code==='KeyY')&&(e.target===refs.title||refs.editor.contains(e.target)||e.target===document.body)){e.preventDefault();applyHistory(e.code==='KeyY'||shift?'redo':'undo');return;}
  if(ctrl&&(e.code==='KeyF'||e.code==='KeyH')){e.preventDefault();openSearch(e.code==='KeyH');return;}
  if(ctrl&&e.code==='KeyN'){e.preventDefault();void(shift?newProject():createNote());return}
  if(ctrl&&e.code==='KeyO'){e.preventDefault();void openProject();return}
  if(ctrl&&e.code==='KeyS'){e.preventDefault();void(shift?saveAs():saveProject());return}
  if(ctrl&&e.code==='Backslash'){e.preventDefault();toggleSidebar();return}
  if(e.key==='F2'){e.preventDefault();if(state)void renameNote(state.activeId);return}
  if(e.key==='Alt'&&!ctrl&&!shift){e.preventDefault();toggleAppMenu()}
 }
 function bind(){
  installV3();bindV3Editor();bindEditorContext();bindNoteList();bindServices();bindAttachments();
  refs.menuToggle.addEventListener('click',e=>{e.stopPropagation();toggleAppMenu();if(e.detail===0&&!refs.appMenu.hidden)refs.appMenu.querySelector('button:not([disabled]):not([hidden])')?.focus();});
  refs.appMenu.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b)void doAction(b.dataset.action)});
  refs.appMenu.addEventListener('keydown',e=>{
   const items=[...refs.appMenu.querySelectorAll('button:not([disabled]):not([hidden])')],at=items.indexOf(document.activeElement);
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenus();refs.menuToggle.focus();}
   else if(items.length&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
    e.preventDefault();items[e.key==='Home'?0:e.key==='End'?items.length-1:(at+items.length+(e.key==='ArrowDown'?1:-1))%items.length].focus();
   }
  });
  refs.context.addEventListener('click',e=>{
   const b=e.target.closest('[data-note-action]');if(!b||b.disabled)return;const action=b.dataset.noteAction,id=activeContextId;closeMenus();
   if(action==='v3-tags')void tagsDialog(id);if(action==='v3-move')void moveFolderDialog(id);
   if(action==='pin-note')void setNotePinned(id);
   if(action==='duplicate')void duplicateNote(id);if(action==='rename')void renameNote(id);if(action==='delete')void deleteNote(id);
   if(action==='read-only')void toggleNoteReadOnly(id);
   if(action==='attachments')void openNoteAttachments(id,true);
   if(action==='move-up')void moveNote(id,id,-1);if(action==='move-down')void moveNote(id,id,1);
  });
  refs.context.addEventListener('keydown',e=>{
   const items=[...refs.context.querySelectorAll('button:not([disabled]):not([hidden])')];
   if(e.key==='Escape'){
    e.preventDefault();e.stopPropagation();
    const anchor=activeContextAnchor||[...refs.list.querySelectorAll('.note-row')].find(row=>row.dataset.id===activeContextId);
    closeMenus();anchor?.focus();return;
   }
   if(!items.length||!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
   e.preventDefault();const current=items.indexOf(document.activeElement);
   const index=e.key==='Home'?0:e.key==='End'?items.length-1:(current+items.length+(e.key==='ArrowDown'?1:-1))%items.length;
   items[index].focus();
  });
  document.addEventListener('pointerdown',e=>{
   if(!e.target.closest('.glass-menu,.note-more,#menu-toggle,#color-popover,#color-button,#heading-popover,#heading-toggle,#v3-marker,#v3-marker-button'))closeMenus();
   if(!e.target.closest('#floating-toolbar,#editor,#color-popover,#v3-marker')&&!e.target.closest('#dialog-backdrop')){refs.toolbar.hidden=true;refs.headingPopover.hidden=true;refs.colorPopover.hidden=true;}
  });
  refs.addNote.addEventListener('click',()=>void createNote());
  refs.saveShortcut.addEventListener('click',()=>void saveProject());
  refs.searchToggle.addEventListener('click',()=>searchOpen?closeSearch():openSearch());
  refs.searchPanel.querySelectorAll('[data-search-scope]').forEach(button=>button.addEventListener('click',()=>{
   searchScope=button.dataset.searchScope;
   refs.searchPanel.querySelectorAll('[data-search-scope]').forEach(b=>{
    const selected=b.dataset.searchScope===searchScope;
    b.classList.toggle('selected',selected);
    b.setAttribute('aria-pressed',String(selected));
   });
   refreshSearchMatches({preferredIndex:0});
  }));
  $('#search-close').addEventListener('click',closeSearch);
  refs.searchQuery.addEventListener('input',()=>{refreshSearchMatches({preferredIndex:0,queryEdit:true});});
  refs.searchQuery.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void navigateSearch(e.shiftKey?-1:1)}});
  refs.searchPrevious.addEventListener('click',()=>void navigateSearch(-1));
  refs.searchNext.addEventListener('click',()=>void navigateSearch(1));
  refs.searchReplacement.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void replaceSearchMatches(false)}});
  refs.searchReplaceOne.addEventListener('click',()=>void replaceSearchMatches(false));
  refs.searchReplaceAll.addEventListener('click',()=>void replaceSearchMatches(true));
  refs.sidebarTab.addEventListener('click',()=>toggleSidebar());
  for(const field of [refs.title,refs.editor]){
   field.addEventListener('beforeinput',e=>{if(editorFrozen()){if(e.cancelable)e.preventDefault();return;}beforeEdit(e);});
   field.addEventListener('drop',e=>{if(editorFrozen())e.preventDefault();});
  }
  api.onEditHistory?.(dir=>{if(document.activeElement===refs.title||refs.editor.contains(document.activeElement))applyHistory(dir);else document.execCommand(dir);});
  refs.title.addEventListener('input',()=>{
   if(editorFrozen())return;
   if(refs.title.dataset.automatic==='true'){refs.title.dataset.automatic='false';refs.title.placeholder=t('Без названия');}
   queueSave();countV3();
   if(searchOpen){refreshSearchMatches();return;}
   updateActiveRowTitle();
  });
  // Enter in the note title moves into the note body, without adding a line
  // break to the title or changing the document contents.
  refs.title.addEventListener('keydown',e=>{
   if(e.key!=='Enter'||e.isComposing)return;
   if(searchOpen&&refs.searchQuery.value.trim()){e.preventDefault();void navigateSearch(e.shiftKey?-1:1);return;}
   e.preventDefault();
   refs.editor.focus();
   const selection=window.getSelection();
   if(!selection)return;
   const range=document.createRange();
   range.selectNodeContents(refs.editor.firstElementChild||refs.editor);
   range.collapse(true);
   selection.removeAllRanges();selection.addRange(range);
  });
  // A native input may scroll to the end when the entire title is selected.
  // Keep its visual start fixed without disrupting partial selections or typing.
  refs.title.addEventListener('select',()=>{
   if(refs.title.selectionStart!==0||refs.title.selectionEnd!==refs.title.value.length)return;
   requestAnimationFrame(()=>{
    if(refs.title.selectionStart===0&&refs.title.selectionEnd===refs.title.value.length)
     refs.title.scrollLeft=0;
   });
  });
  refs.editor.addEventListener('input',e=>{if(editorFrozen())return;if(e.inputType==='insertParagraph'||e.inputType==='insertLineBreak')clearEmptyLineFormatting();autoLinkInput(e);countV3();queueSave();if(searchOpen)refreshSearchMatches();scheduleCaretBottomInset();});
  refs.editor.addEventListener('compositionend',()=>{if(linkAtCaret())queueSave();});
  refs.editor.addEventListener('copy',copyEditorText);
  refs.editor.addEventListener('cut',copyEditorText);
  refs.editor.addEventListener('paste',pasteEditorText);
  refs.editor.addEventListener('click',e=>{
   const a=e.target.closest('a[href]');if(!a||e.button!==0)return;
   e.preventDefault();if(projectOperation||state?.locked||lockPending||(!e.ctrlKey&&!e.metaKey&&!window.getSelection()?.isCollapsed))return;
   const url=window.NocturneContent.safeLink(a.getAttribute('href'));if(url)window.open(url,'_blank','noopener,noreferrer');
  });
  document.addEventListener('selectionchange',()=>{scheduleEditorSelectionPaint();if(!refs.dialog.hidden)return;requestAnimationFrame(adjustToolbar);});
  refs.editor.addEventListener('keyup',()=>{adjustToolbar();scheduleCaretBottomInset();});refs.editor.addEventListener('mouseup',adjustToolbar);
  refs.scroll.addEventListener('scroll',()=>{scheduleEditorSelectionPaint();if(!refs.toolbar.hidden)requestAnimationFrame(adjustToolbar);});
  refs.editor.addEventListener('scroll',scheduleEditorSelectionPaint,true);
  refs.toolbar.addEventListener('pointerdown',e=>{if(e.target.closest('button'))e.preventDefault()});
  refs.toolbar.addEventListener('click',e=>{const b=e.target.closest('[data-format]');if(b)void formatAction(b.dataset.format)});
  refs.colorPopover.addEventListener('pointerdown',e=>e.preventDefault());
  const chooseHeading=b=>{restoreRange();editorCommand('formatBlock','<'+b.dataset.heading+'>');refs.headingPopover.hidden=true;$('#heading-toggle').setAttribute('aria-expanded','false');queueSave();requestAnimationFrame(adjustToolbar)};
  refs.headingPopover.addEventListener('pointerdown',e=>{const b=e.target.closest('[data-heading]');e.preventDefault();if(b)chooseHeading(b)});
  refs.headingPopover.addEventListener('click',e=>{const b=e.target.closest('[data-heading]');if(b&&e.detail===0)chooseHeading(b)});
  refs.colorPopover.addEventListener('click',e=>{
   const b=e.target.closest('[data-color]');if(!b)return;
   if(b.hasAttribute('data-theme-color'))editSelectedColor('color',null);
   else{restoreRange();editorCommand('foreColor',b.dataset.color);decorateMarkers();queueSave();}
   refs.colorPopover.hidden=true;adjustToolbar();
  });
  refs.dialogCancel.addEventListener('click',()=>resolveDialog(false));refs.dialogConfirm.addEventListener('click',()=>resolveDialog(true));
  refs.dialogInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();resolveDialog(true)}});
  refs.dialogOptions.addEventListener('keydown',e=>{if(e.target.matches('[data-password]')&&e.key==='Enter'){e.preventDefault();resolveDialog(true);}});
  refs.dialogOptions.addEventListener('click',e=>{
   const b=e.target.closest('[data-password-eye]');if(!b)return;
   const field=refs.dialogOptions.querySelector('#password-'+b.dataset.passwordEye);if(!field)return;
   const show=field.type==='password';field.type=show?'text':'password';b.innerHTML=privacyIcon(show?'eyeOff':'eye');b.title=t(show?'Скрыть пароль':'Показать пароль');b.setAttribute('aria-label',b.title);field.focus();
  });
  refs.dialog.addEventListener('pointerdown',e=>{if(e.target===refs.dialog)resolveDialog(false)});
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.glass-select'))closeGlassOptions();});
  settingsControlEvents();resizeSidebar();
  if(typeof ResizeObserver!=='undefined'){
   const layoutObserver=new ResizeObserver(()=>{syncSidebarWidth();scheduleEditorSelectionPaint();});
   layoutObserver.observe(refs.win.querySelector('.workarea'));layoutObserver.observe(refs.scroll);
  }
  else window.addEventListener('resize',syncSidebarWidth);
  document.addEventListener('keydown',onKey);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)void flush()});
  window.addEventListener('blur',()=>{scheduleEditorSelectionPaint();if(state)void flush();});
  window.addEventListener('focus',scheduleEditorSelectionPaint);
  $('#min-btn').addEventListener('click',async()=>{const x=await api.windowAction('minimize');if(x?.previewMessage)toast(x.previewMessage)});
  $('#max-btn').addEventListener('click',async()=>{const x=await api.windowAction('maximize');if(x?.previewMessage)toast(x.previewMessage)});
  $('#close-btn').addEventListener('click',async()=>{if(projectOperation||!await flush())return;const x=await api.windowAction('close');if(x?.previewMessage)toast(x.previewMessage)});
  api.onDraftDecision?.(request=>void askDraftDecision(request));
  api.onBeforeClose(async()=>{if(projectOperation||!refs.dialog.hidden){api.closeConfirmed(false);return;}let ok=false;try{ok=await flush();}catch(error){report(error);}finally{api.closeConfirmed(ok);}});
  api.onExternalOpen?.(()=>{externalWaiting=true;void drainExternal();});
  api.onWindowState(v=>{refs.win.classList.toggle('is-maximized',v);$('#max-btn').title=t(v?'Восстановить размер':'Развернуть');});
 }
 async function start(){
  let pendingOpen=null;
  await featuresReady;history=new window.NocturneUndoBuffer();installFeatureUI();localizeTree(document.body,true);bind();
  try{
   const boot=await api.bootstrap();settings={...DEFAULT_SETTINGS,...boot.settings};
   if(/^\d+\.\d+\.\d+$/.test(boot.version))appVersion=boot.version;
   applyLanguage();applySettings();syncProject(boot.project);sidebarSaved=!!boot.sidebarCollapsed;applySidebarCollapsed(sidebarSaved);pendingOpen=boot.pendingOpen||null;
   if(boot.openError)toast(t('Не удалось открыть проект')+' · '+boot.openError);
  }
  catch(e){report(e);refs.title.value=t('Ошибка загрузки');refs.editor.textContent=errorText(settings.language,e.message)}
  if(!api.isDesktop){toast('Интерактивная версия в браузере · проекты .ns — в Windows-приложении')}
  if(api.isDesktop&&typeof api.notifyUIReady==='function'){
   // Electron must never display a raw transparent window or empty first frame.
   await shellStylesReady;
   await document.fonts.ready;
   let announced=false;
   const announce=()=>{if(announced)return;announced=true;api.notifyUIReady()};
   requestAnimationFrame(()=>requestAnimationFrame(announce));
   // Hidden renderers may throttle animation frames; ensure no invisible window.
   setTimeout(announce,200);
  }
  if(pendingOpen)void runProjectTask(()=>completeOpen(pendingOpen));
 }
 void start();
})();
