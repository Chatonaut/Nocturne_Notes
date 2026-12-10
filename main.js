'use strict';
const {app,BrowserWindow,ipcMain,dialog,shell,Menu,Tray,nativeImage,nativeTheme,screen,powerMonitor,globalShortcut,session} = require('electron');
// Packaged diagnostic is intentionally isolated from normal profile initialization.
// It cannot execute external JS or access a user-selected project.
if(app.isPackaged&&process.argv.includes('--nocturne-verify-native')){
 const fs=require('node:fs');
 const path=require('node:path');
 const os=require('node:os');
 const diagnosticProfile=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-native-check-'));
 app.setPath('userData',diagnosticProfile);
 app.setPath('sessionData',diagnosticProfile);
 app.once('quit',()=>{
  try{fs.rmSync(diagnosticProfile,{recursive:true,force:true});}catch(error){console.warn('Native diagnostic profile cleanup:',error.message);}
 });
 Promise.resolve().then(async()=>{
  await app.whenReady();
  require('./cipher-db').verifyNativeRuntime();
  await require('./project-maintenance').verifyMaintenanceRuntime();
 }).then(()=>app.exit(0),e=>{console.error('Packaged native verification failed:',e.message);app.exit(1);});
}else{
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const services=require('./v3-services');
const attachments=require('./attachments');
const attachmentFiles=require('./attachment-files');
const {runMaintenance,sameIdentity}=require('./project-maintenance');
const {performance}=require('node:perf_hooks');
const appVersion=require('./package.json').version;
const processStartedAt=performance.now();
let backendReadyAt=0;
let firstWindowCreatedAt=0;
const {exists,encryptedFile,sameFile,assertReplaceable,publishCopy,withProjectTemp,withProjectTempAsync}=require('./project-files');
const {newProjectV3,ProjectStoreV3}=require('./storage-v3');
// Open supported projects without modifying files in a foreign format.
const openProjectStore=(file,password)=>new ProjectStoreV3(file,password);
const {markdown:htmlToMarkdown,plainText:noteToText,exportHTML}=require('./html-content');
const {valid:validIPC,sameLocalFileURL}=require('./ipc-contract');
const {safeLink}=require('./content-policy');
const {pathToFileURL}=require('node:url');
const {RecoveryStore}=require('./recovery');
const {isManagedDraft,withinDraftDirectory,cleanDrafts,safeDirectory}=require('./drafts');
const {roundWindowRegion}=require('./window-shape');
const {cornerResizeBounds}=require('./corner-resize');
let win=null, store=null, prefs={}, prefsPath='', closeApproved=false, recovery=null;
let tray=null,trayMenu=null,quitRequested=false,closePending=false,rendererReady=false,activateAfterClose=false;
let rendererGeneration=0,recoveringRenderer=false;
let lockedPath=null,pendingUnlock=null,pendingExternal=null,pendingDraftDecision=null,transitionBusy=false;
let attachmentJob=null,maintenanceJob=null;
let attachmentSession=crypto.randomUUID();
let startupOpenError=null;
let captureWindow=null,captureSession=null,autoLock=null,lockReceipt=null,lockInProgress=false,lastBackupRequest=0,lastUpdateCheck=0,latestUpdate=null,serviceTimer=null,lockIdleTimer=null;
/** @typedef {{owner:ProjectStoreV3, token:string, phase:'picker'|'preview'|'running', cancelled:boolean, plan?:import('./v3-services').ImportPlan}} ImportJob */
/** @type {ImportJob|null} */
let importJob=null;
let lastUserActivityAt=Date.now();
const isWin=process.platform==='win32';
// Installed editions share one dedicated profile; Portable remains isolated.
 // Upgrades and uninstall must never move or delete either user-data profile.
 // Managed temporary drafts have an explicit lifecycle.
 const isPortable=app.isPackaged&&!!process.env.PORTABLE_EXECUTABLE_FILE;
 if(app.isPackaged){
  const profile=path.join(app.getPath('appData'),isPortable?'Nocturne Notes Portable':'Nocturne Notes');
  fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
 }
// CI-only startup trace. Fixed file in the existing profile, no command,
// caller-selected destination, note contents or passwords. Normal startup
// neither creates this file nor changes its behavior.
const traceStartup=process.env.GITHUB_ACTIONS==='true'&&process.env.NOCTURNE_CI_STARTUP_TRACE==='1';
function startupTrace(stage,detail={}){
 if(!traceStartup)return;
 try{
  const dir=app.getPath('userData');
  fs.mkdirSync(dir,{recursive:true});
  fs.appendFileSync(path.join(dir,'startup-diagnostics.jsonl'),JSON.stringify({stage,elapsedMs:Math.round(performance.now()-processStartedAt),...detail})+'\n');
 }catch(e){console.error('CI startup trace:',e.message);}
}
startupTrace('main-loaded',{packaged:app.isPackaged,portable:isPortable,profile:app.getPath('userData'),appData:app.getPath('appData')});
// Enforce a single instance per edition/profile, including tray-hidden windows.
const ownsInstance=app.requestSingleInstanceLock();
startupTrace('instance-lock',{owned:ownsInstance});
if(!ownsInstance)app.exit(0);
// Native menus follow the dark Nocturne window even when Windows uses a light theme.
nativeTheme.themeSource='dark';
let cornerDrag=null, cornerMoveTimer=null;
const CORNER_FRAME_MS=16;
// Diagnostic fallback: add --corner-mode=native to test Windows DWM corners.
// Alpha mode removes the separate opaque backing; shape remains a diagnostic.
const cornerMode=!isWin?'native':process.argv.includes('--corner-mode=shape')?'shape':process.argv.includes('--corner-mode=native')?'native':'alpha';
const alphaMode=isWin&&cornerMode==='alpha';
let manualMaximized=false,restoreBounds=null;
const resizeDirections=['nw','ne','sw','se','n','s','w','e'];
function isWindowMaximized(){return !!win&&(manualMaximized||win.isMaximized());}
function resizeBounds(bounds,direction,dx,dy){
 if(direction==='n'||direction==='s')return cornerResizeBounds(bounds,direction+'e',0,dy,740,480);
 if(direction==='w'||direction==='e')return cornerResizeBounds(bounds,'s'+direction,dx,0,740,480);
 return cornerResizeBounds(bounds,direction,dx,dy,740,480);
}
function toggleMaximize(){
 if(!win||win.isDestroyed())return;
 stopCornerDrag();
 if(!alphaMode){win.isMaximized()?win.unmaximize():win.maximize();return;}
 if(manualMaximized){
  manualMaximized=false;
  if(restoreBounds)win.setBounds(restoreBounds);
  restoreBounds=null;
 }else{
  restoreBounds=win.getBounds();manualMaximized=true;
  win.setBounds(screen.getDisplayMatching(restoreBounds).workArea);
 }
 win.webContents.send('app:window-state',manualMaximized);
}
const {safeSettings}=require('./settings');
const {text:translate,errorText}=require('./i18n');
const t=key=>translate(prefs?.settings?.language||'en',key);
const localError=error=>errorText(prefs?.settings?.language||'en',error);
function readPrefs(){
 prefsPath=path.join(app.getPath('userData'),'preferences.json');
 prefs=services.readPreferences(prefsPath);
 if(!Array.isArray(prefs.recent))prefs.recent=[];
 // Respect valid saved preferences. Defaults apply only to missing or invalid values.
 prefs.settings=safeSettings(prefs.settings||{});
}
function writePrefs(){
 const dir=path.dirname(prefsPath);fs.mkdirSync(dir,{recursive:true});
 withProjectTemp(prefsPath,tmp=>{
  fs.writeFileSync(tmp,JSON.stringify(prefs,null,2),{encoding:'utf8',flag:'wx',flush:true});
  fs.renameSync(tmp,prefsPath);
 });
}
function ensureProject(){if(!store)throw new Error('Нет открытого проекта');}
function ensureV3(){ensureProject();if(store.formatVersion!==3)throw new Error('Эта функция доступна только в проектах Nocturne Notes 3.0');}
const projectLocale=()=>prefs.settings.language||'en';
function projectData(snapshot){
 if(lockedPath&&!store)return {path:lockedPath,name:isDraftPath(lockedPath)?t('Новый проект'):path.basename(lockedPath,'.ns'),notes:[],activeId:null,encrypted:true,locked:true,isDraft:isDraftPath(lockedPath)};
 ensureProject();
 snapshot??=store.snapshot(projectLocale());
 const isDraft=isDraftPath(store.path);
 // The internal UUID remains on disk for crash-safe recovery but is never UI text.
 return {...snapshot,name:isDraft?t("Новый проект"):snapshot.name,isDraft,attachmentSession};
}
const draftDirectory=()=>path.join(app.getPath('userData'),'drafts');
function isDraftPath(filePath){return isManagedDraft(draftDirectory(),filePath);}
function cleanupDrafts(options={}){
 try{cleanDrafts(draftDirectory(),{...options,recovery});}
 catch(error){console.warn('Draft cleanup failed:',error.message);return false;}
 return true;
}
function currentPath(){return store?.path||lockedPath;}
function draftHasData(){
 const file=currentPath();if(!isDraftPath(file))return false;
 if(!store||store.encrypted)return true;
 const defaultTitles=['','Новая заметка','Без названия','New note','New Note','Untitled',t('Новая заметка'),t('Без названия')];
 return store.draftHasData(defaultTitles);
}
function finishDraftDecision(choice){
 const pending=pendingDraftDecision;if(!pending)return;
 pendingDraftDecision=null;pending.resolve(choice);
}
async function confirmDraftLeave(){
 if(!draftHasData())return true;
 if(pendingDraftDecision||!win||win.isDestroyed()||!rendererReady)return false;
 const file=currentPath(),token=crypto.randomUUID();
 showWindow();
 const choice=await new Promise(resolve=>{
  pendingDraftDecision={token,resolve};
  try{win.webContents.send('app:confirm-draft',{token});}catch{finishDraftDecision('cancel');}
 });
 if(choice==='save')return !!store&&!isDraftPath(store.path);
 return choice==='discard'&&currentPath()===file;
}
async function transition(fn){
 if(transitionBusy||closePending||autoLock||importJob)return null;
 if(captureWindow)throw Error('Закройте окно быстрой заметки перед сменой проекта');
 transitionBusy=true;try{return await fn();}finally{transitionBusy=false;}
}
async function openWithDraft(file){
 if(currentPath()&&sameFile(currentPath(),file))return requestOpen(file);
 if(withinDraftDirectory(draftDirectory(),file))throw new Error('Выберите другое расположение проекта');
 if(!await confirmDraftLeave())return null;
 return requestOpen(file);
}
function finishDraftExit(){
 const file=currentPath();
 if(store){store.close();store=null;}lockedPath=null;pendingUnlock=null;
 if(!isDraftPath(file)||cleanupDrafts({only:file})){
  if(isDraftPath(file))prefs.lastProject=null;
  prefs.activeDraft=null;
 }else{
  if(isDraftPath(file))prefs.activeDraft=file;
  dialog.showErrorBox('Nocturne Notes',t('Не удалось очистить черновики'));
 }
 // The close event persists this state together with window bounds.
}
function remember(filePath){
 prefs.lastProject=filePath;
 prefs.activeDraft=isDraftPath(filePath)?filePath:null;
 // Recover drafts on launch but never list internal drafts as user projects.
 prefs.recent=prefs.recent.filter(p=>!isDraftPath(p)&&p!==filePath&&exists(p));
 if(!isDraftPath(filePath))prefs.recent.unshift(filePath);
 prefs.recent=prefs.recent.slice(0,8);
 writePrefs();
}
function changeProject(filePath,password=null){
 if(autoLock||importJob||captureWindow)throw Error('Project is busy');
 if(store&&sameFile(store.path,filePath))return projectData();
 const next=openProjectStore(filePath,password),old=store,oldPath=currentPath();
 const previous={lastProject:prefs.lastProject,activeDraft:prefs.activeDraft,recent:prefs.recent};
 try{
  if(recovery)recovery.restore(next);
  next.snapshot(); // validate all metadata before replacing or deleting the current draft
  remember(filePath);
  try{old?.close();}catch(error){Object.assign(prefs,previous);writePrefs();throw error;}
 }catch(error){Object.assign(prefs,previous);next.close();throw error;}
 store=next;lockedPath=null;pendingUnlock=null;attachmentSession=crypto.randomUUID();
 if(old&&!attachmentFiles.cleanupOpened())notifyMain('app:attachment-cleanup');
 if(isDraftPath(oldPath)&&!sameFile(oldPath,filePath))cleanupDrafts({only:oldPath});
 return projectData();
}
function requestOpen(file){
 if(autoLock||importJob||captureWindow)throw Error('Project is busy');
 if(store&&sameFile(store.path,file))return projectData();
 if(encryptedFile(file)){
  const token=crypto.randomUUID();pendingUnlock={token,file};
  return unlockRequest(pendingUnlock);
 }
 return openWithMigration(file);
}
async function openWithMigration(file,password=null,unlock=null){
 try{return changeProject(file,password);}
 catch(error){if(error.code!=='ERR_NOCTURNE_MIGRATION_REQUIRED')throw error;}
 const generation=rendererGeneration;
 const cancelled=()=>rendererGeneration!==generation||autoLock||unlock&&pendingUnlock!==unlock;
 const allow=await dialog.showMessageBox(win,{type:'info',title:t('Копия проекта для Nocturne Notes 3.1.0'),
  message:t('Для этого проекта нужна копия в формате 3.1.'),detail:t('Исходный файл останется без изменений. Копия сохранит прежний пароль.'),
  buttons:[t('Отмена'),t('Создать копию')],defaultId:1,cancelId:0});
 if(allow.response!==1||cancelled())return null;
 const chosen=await dialog.showSaveDialog(win,{title:t('Копия проекта для Nocturne Notes 3.1.0'),defaultPath:path.join(path.dirname(file),path.basename(file,'.ns')+' (3.1).ns'),filters:[{name:t('Проект Nocturne Notes'),extensions:['ns']}]});
 if(chosen.canceled||cancelled())return null;
 const target=/\.ns$/i.test(chosen.filePath)?chosen.filePath:chosen.filePath+'.ns';
 if(withinDraftDirectory(draftDirectory(),target)||exists(target))throw new Error('Выберите другое имя файла');
 const original=new ProjectStoreV3(file,password,{migrationSource:true});
 try{original.migrateTo(target,copy=>recovery.restore(copy,file));}
 finally{original.close();}
 return changeProject(target,password);
}
function unlockRequest({token,file}){return {passwordRequired:true,token,name:isDraftPath(file)?t('Новый проект'):path.basename(file)};}
function lockedRequest(){
 if(!lockedPath)return null;
 // Repeated bootstrap reads must not invalidate an in-progress challenge.
 // A different pending target belongs to an explicit Open, not this bootstrap.
 if(pendingUnlock)return pendingUnlock.file===lockedPath?unlockRequest(pendingUnlock):null;
 pendingUnlock={token:crypto.randomUUID(),file:lockedPath};return unlockRequest(pendingUnlock);
}
function clearPending(token){if(pendingUnlock?.token===token)pendingUnlock=null;}
function keyBytes(value){return Buffer.from(value,'utf8');}
function cleanupDeletedRecovery(id){
 // The trash transaction has already committed. A sidecar cleanup failure
 // must not make the renderer believe that deletion failed.
 if(!store.encrypted){try{recovery.remove(store.path,id);}catch(e){console.warn('Recovery cleanup failed:',e.message);}}
}
async function changeProtection(password){
 if(autoLock||importJob||captureWindow)throw Error('Project is busy');
 ensureProject();
 const old=store,source=old.path;
 // Replacing a hard-linked file leaves the original bytes at its other names.
 const expected=assertReplaceable(source,false); // the open database may still own its journal
 if(!expected)throw new Error('Файл проекта изменился');
 const prior=old.password?Buffer.from(old.password):null;
 try{return await withProjectTempAsync(source,async tmp=>{
  if(store!==old||autoLock)throw Error('Операция с проектом отменена');
  // Any pending recovery must be included in the verified destination.
  recovery.restore(old);
  await makeStagedCopy(old,tmp,password);
  recovery.clearProject(source); // never keep an old plaintext recovery sidecar
  store.close();store=null;
  try{publishCopy(tmp,source,expected);}
  catch(e){
   try{store=openProjectStore(source,prior);}catch{lockedPath=prior?source:null;}
   throw e;
  }
  try{store=openProjectStore(source,password);}
  catch(e){
   // The complete destination was reopened and verified before replacement.
   // Preserve it; do not guess or roll back by recreating plaintext.
   lockedPath=password?source:null;throw e;
  }
  lockedPath=null;pendingUnlock=null;attachmentSession=crypto.randomUUID();attachmentFiles.cleanupOpened();remember(source);return projectData();
 });}finally{prior?.fill(0);}
}
function launchFile(argv,cwd=process.cwd()){
 const arg=argv.find(value=>typeof value==='string'&&value.toLowerCase().endsWith('.ns'));
 return arg?path.resolve(cwd,arg):null;
}
function createDraft(){
 const file=path.join(draftDirectory(),`draft-${crypto.randomUUID()}.ns`);
 safeDirectory(draftDirectory());
 newProjectV3(file,[{title:'',html:'<p></p>'}]);
 return changeProject(file);
}
function initProject(){
 const cli=launchFile(process.argv);
 // A draft marker survives only an uncompleted session. Restore it even if
 // restore-last-project is disabled; a CLI open is deferred until recovery.
 safeDirectory(draftDirectory());
 const crashed=isDraftPath(prefs.activeDraft)&&exists(prefs.activeDraft)?prefs.activeDraft:null;
 // Preserve any orphaned drafts at startup.
 if(crashed){
  try{
   const st=fs.lstatSync(crashed);
   if(!st.isFile()||st.isSymbolicLink())throw new Error('Unsafe draft file');
   if(cli&&!sameFile(cli,crashed))pendingExternal=cli;
   if(encryptedFile(crashed)){lockedPath=crashed;return projectData();}
   return changeProject(crashed);
  }catch(cause){throw new Error(t('Не удалось восстановить черновик'),{cause});}
 }
 const candidate=cli||(prefs.settings.restoreLastProject?prefs.lastProject:null);
 if(candidate&&!isDraftPath(candidate)){
  try{if(encryptedFile(candidate)){lockedPath=candidate;return projectData();}return changeProject(candidate);}
  catch(error){if(error.code==='ERR_NOCTURNE_MIGRATION_REQUIRED')pendingExternal=candidate;else startupOpenError=localError(error);}
 }
 return createDraft();
}
function configureSpellchecker(){
 if(!win||win.isDestroyed())return;
 const session=win.webContents.session;
 try{
  session.setSpellCheckerEnabled(!!prefs.settings.spellcheckEnabled);
  if(prefs.settings.spellcheckEnabled){
   const available=session.availableSpellCheckerLanguages||[];
   const languages=['ru','en-US'].filter(v=>available.includes(v));
   if(languages.length)session.setSpellCheckerLanguages(languages);
  }
 }catch(e){console.warn('Spellchecker not available:',e.message)}
}
let editorSuggestions=[];
function installTextContextMenu(){
 win.webContents.on('context-menu',(_event,params)=>{
  editorSuggestions=[];
  if(params.isEditable&&params.formControlType==='none'){
   const can=params.editFlags||{};
   editorSuggestions=prefs.settings.spellcheckEnabled?(params.dictionarySuggestions||[]).slice(0,6).filter(word=>word.length<=120):[];
   win.webContents.send('app:editor-context',{x:params.x,y:params.y,keyboard:params.menuSourceType==='keyboard',
    cut:!!can.canCut,copy:!!can.canCopy,paste:!!can.canPaste,misspelled:!!params.misspelledWord,suggestions:editorSuggestions});
   return;
  }
  if(!params.isEditable){
   if(params.selectionText&&params.editFlags?.canCopy)Menu.buildFromTemplate([{label:t('Копировать'),role:'copy'}]).popup({window:win});
   return;
  }
  const items=[];
  if(prefs.settings.spellcheckEnabled&&params.misspelledWord){
   for(const word of (params.dictionarySuggestions||[]).slice(0,6))items.push({label:word,click:()=>win.webContents.replaceMisspelling(word)});
   if(!params.dictionarySuggestions?.length)items.push({label:t("Нет предложений"),enabled:false});
   items.push({type:'separator'});
  }
  const flags=params.editFlags||{};
  items.push({label:t("Отменить"),click:()=>win.webContents.send('app:edit-history','undo')},
   {label:t("Повторить"),click:()=>win.webContents.send('app:edit-history','redo')},
   {type:'separator'},
   {label:t("Вырезать"),role:'cut',enabled:!!flags.canCut},
   {label:t("Копировать"),role:'copy',enabled:!!flags.canCopy},
   {label:t("Вставить"),role:'paste',enabled:!!flags.canPaste},
   {type:'separator'},{label:t("Выделить все"),role:'selectAll'});
  if(params.inputFieldType!=='password'){
   const cmd=(ru,en,action)=>({label:prefs.settings.language==='ru'?ru:en,click:()=>win.webContents.send('app:editor-structure',{action,x:params.x,y:params.y})});
   items.push({type:'separator'},cmd('Чек-лист','Checklist','checklist'),cmd('Таблица…','Table…','manage-or-insert'));
  }
  Menu.buildFromTemplate(items).popup({window:win});
 });
}
// Win32's shaped window region controls both visible pixels and mouse hit testing.
// That is fundamentally different from CSS border-radius, which clips only HTML.
let appliedRegionKey='';
function updateWindowRegion(){
 if(!isWin||cornerMode!=='shape'||!win||win.isDestroyed())return;
 try{
  const maximized=win.isMaximized()||win.isFullScreen();
  const [width,height]=win.getSize();
  const key=maximized?'maximized':`${width}x${height}`;
  if(key===appliedRegionKey)return; // Never rebuild an identical region.
  // This call is synchronous: do not schedule it with setTimeout or rAF.
  // Keep the native region synchronized with the compositor while dragging.
  win.setShape(maximized?[]:roundWindowRegion(width,height,29));
  appliedRegionKey=key;
 }catch(e){
  console.warn('Rounded Win32 region unavailable; using system window corners:',e.message);
 }
}
function stopCornerDrag(){
 if(cornerMoveTimer!==null){clearTimeout(cornerMoveTimer);cornerMoveTimer=null;}
 cornerDrag=null;
}
function applyCornerMove(){
 if(cornerMoveTimer!==null){clearTimeout(cornerMoveTimer);cornerMoveTimer=null;}
 const drag=cornerDrag;
 if(!drag||!drag.point||!win||win.isDestroyed()||isWindowMaximized()||win.isFullScreen())return;
 const point=drag.point;drag.point=null;drag.appliedAt=performance.now();
 const next=resizeBounds(drag.bounds,drag.corner,point.x-drag.start.x,point.y-drag.start.y);
 if(next){
  const current=win.getBounds();
  if(current.x===next.x&&current.y===next.y&&current.width===next.width&&current.height===next.height)return;
  // Bounds are coalesced, but the native region is always updated synchronously.
  win.setBounds(next);updateWindowRegion();
 }
}
function queueCornerMove(point){
 if(!cornerDrag)return;
 cornerDrag.point=point;
 const elapsed=performance.now()-cornerDrag.appliedAt;
 if(elapsed>=CORNER_FRAME_MS){applyCornerMove();return;}
 if(cornerMoveTimer===null)cornerMoveTimer=setTimeout(applyCornerMove,CORNER_FRAME_MS-elapsed);
}
function destroyTray(){
 if(tray&&!tray.isDestroyed())tray.destroy();
 tray=null;trayMenu=null;
}
// Windows DWM may briefly replay a previously hidden transparent surface.
 // Mask only the subsequent tray/lock reveal, not the first-frame startup.
 let revealTimer=null;
 function cancelWindowReveal(){if(revealTimer!==null){clearTimeout(revealTimer);revealTimer=null;}}
 function hideMainWindow(){
  cancelWindowReveal();if(!win||win.isDestroyed())return;
  if(alphaMode){try{win.setOpacity(0);}catch{}}
  win.hide();
 }
 function showHiddenWindow(){
  if(!alphaMode){win.show();return;}
  const owner=win;cancelWindowReveal();
  try{owner.setOpacity(0);}catch{owner.show();return;}
  owner.show();
  revealTimer=setTimeout(()=>{
   revealTimer=null;
   if(owner!==win||owner.isDestroyed()||!owner.isVisible()||owner.isMinimized()||autoLock||lockReceipt||lockInProgress)return;
   try{owner.setOpacity(1);}catch(error){console.warn('Window reveal opacity:',error.message);}
  },180);
 }
 function showWindow(){
 if(!win||win.isDestroyed()||!rendererReady||autoLock||lockReceipt||lockInProgress)return;
 // A global shortcut may not immediately refresh Windows' system-idle clock.
 // Treat an explicit app activation as input, then continue honoring OS-wide idle.
 lastUserActivityAt=Date.now();
 if(closePending&&!quitRequested){activateAfterClose=true;return;}
 if(win.isMinimized()){win.restore();return;}
 if(!win.isVisible()){showHiddenWindow();return;}
 if(revealTimer!==null)return;
 if(alphaMode&&win.getOpacity()!==1)win.setOpacity(1);
 if(!win.isFocused())win.focus();
}
function toggleMainWindow(){
 if(!win||win.isDestroyed()||!rendererReady||autoLock||lockReceipt||lockInProgress||quitRequested)return;
 if(closePending||win.isMinimized()||!win.isVisible()||!win.isFocused()){
  showWindow();
  return;
 }
 if(transitionBusy||importJob||captureWindow)return;
 lastUserActivityAt=Date.now();
 stopCornerDrag();
 if(prefs.settings.minimizeToTray&&tray&&!tray.isDestroyed())hideMainWindow();
 else win.minimize();
}
function requestQuit(){
 quitRequested=true;
 if(!win||win.isDestroyed()){app.quit();return;}
 if(!rendererReady)closeApproved=true;
 win.close();
}
function trayImage(){
 const source=nativeImage.createFromPath(path.join(__dirname,'assets','nocturne-notes-logo.png'));
 if(source.isEmpty())throw new Error('Tray icon is empty');
 const {width,height}=source.getSize(),bitmap=source.toBitmap();
 let x0=width,y0=height,x1=0,y1=0;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(bitmap[(y*width+x)*4+3]>8){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
 if(x1<=x0||y1<=y0)throw new Error('Tray icon has no visible pixels');
 const side=Math.min(Math.max(x1-x0+1,y1-y0+1)+2,width,height);
 const x=Math.max(0,Math.min(width-side,Math.round((x0+x1+1-side)/2))),y=Math.max(0,Math.min(height-side,Math.round((y0+y1+1-side)/2)));
 const crop=source.crop({x,y,width:side,height:side}),result=nativeImage.createEmpty();
 for(const scale of [1,1.25,1.5,1.75,2,2.5,3,4]){const size=Math.round(16*scale);result.addRepresentation({scaleFactor:scale,buffer:crop.resize({width:size,height:size,quality:'best'}).toPNG()});}
 return result;
}
function syncTray(){
 if(!prefs.settings.minimizeToTray){destroyTray();return true;}
 try{
  if(!tray||tray.isDestroyed()){
   const logo=trayImage();
   tray=new Tray(logo);
   tray.setToolTip('Nocturne Notes');
   tray.on('click',showWindow);
  }
  trayMenu=Menu.buildFromTemplate([
   {id:'tray-open',label:t('Открыть Nocturne Notes'),click:showWindow},
   {type:'separator'},
   {id:'tray-exit',label:t('Выход'),click:requestQuit}
  ]);
  tray.setContextMenu(trayMenu);
  return true;
 }catch(error){
  console.error('Could not create the notification area icon:',error);
  destroyTray();return false;
 }
}
// Test access stays in the Electron main process, never in the renderer bridge.
if(!app.isPackaged)module.exports={getTray:()=>tray,getTrayMenu:()=>trayMenu,trayImage,showWindow,toggleMainWindow};
function initialWindowBounds(saved={}){
 const width=Math.max(740,Number.isSafeInteger(saved.width)?saved.width:1400);
 const height=Math.max(480,Number.isSafeInteger(saved.height)?saved.height:800);
 const {x,y}=saved;
 if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return {width,height};
 const visible=screen.getAllDisplays().some(({workArea:area})=>{
  const titleWidth=Math.min(x+width,area.x+area.width)-Math.max(x,area.x);
  const titleHeight=Math.min(y+48,area.y+area.height)-Math.max(y,area.y);
  return titleWidth>=120&&titleHeight>=24;
 });
 if(visible)return {x,y,width,height};
 const area=screen.getPrimaryDisplay().workArea;
 const fittedWidth=Math.max(740,Math.min(width,area.width));
 const fittedHeight=Math.max(480,Math.min(height,area.height));
 return {
  x:area.x+Math.max(0,Math.floor((area.width-fittedWidth)/2)),
  y:area.y+Math.max(0,Math.floor((area.height-fittedHeight)/2)),
  width:fittedWidth,height:fittedHeight
 };
}
function makeWindow(){
 rendererReady=false;closePending=false;quitRequested=false;activateAfterClose=false;
 appliedRegionKey='';manualMaximized=false;restoreBounds=null;
 firstWindowCreatedAt=performance.now();
 win=new BrowserWindow({
  ...initialWindowBounds(prefs.bounds||{}),
  minWidth:740,minHeight:480,show:false,frame:false,
  transparent:!isWin||alphaMode,
  backgroundColor:isWin&&!alphaMode?'#050505':'#00000000',backgroundMaterial:'none',
  roundedCorners:cornerMode==='native',thickFrame:isWin&&!alphaMode,hasShadow:true,
  // Keep size constraints dynamic; thickFrame remains disabled in alpha mode.
  resizable:true,
  title:'Nocturne Notes',icon:path.join(__dirname,'assets','nocturne-notes-logo.png'),autoHideMenuBar:true,
  webPreferences:{preload:path.join(__dirname,'preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,additionalArguments:['--nocturne-corner-mode='+cornerMode]}
 });
 // The acrylic DWM backing fills the rectangular window behind the rounded
 // HTML app, so keep the OS backing fully transparent instead.
 if(isWin&&!alphaMode && typeof win.setBackgroundMaterial==='function'){
   try{win.setBackgroundMaterial('none');}catch{ /* transparent window fallback */ }
 }
 // Clip the real Win32 drawing/input region BEFORE showing the first frame.
 updateWindowRegion();
 // Update the Win32 clipping region inside the native resize event, not on
 // the next event-loop turn. A final sync also covers maximize/restore.
 win.on('resize',updateWindowRegion);
 win.on('resized',updateWindowRegion);
 win.on('restore',updateWindowRegion);
 win.on('hide',cancelWindowReveal);
 win.on('minimize',()=>{if(revealTimer!==null){cancelWindowReveal();if(alphaMode)win.setOpacity(1);}});
 win.on('closed',cancelWindowReveal);
 win.on('maximize',updateWindowRegion);
 win.on('unmaximize',updateWindowRegion);
 configureSpellchecker();installTextContextMenu();
 win.webContents.setWindowOpenHandler(({url})=>{const checked=safeLink(url);if(checked)void shell.openExternal(checked).catch(()=>{});return {action:'deny'};});
  win.webContents.on('will-navigate',event=>event.preventDefault());
  win.webContents.on('will-frame-navigate',event=>event.preventDefault());
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
 if(traceStartup){
  win.webContents.on('preload-error',(_event,_preloadPath,error)=>startupTrace('preload-error',{message:String(error?.message||error).slice(0,500)}));
  win.webContents.on('render-process-gone',(_event,details)=>startupTrace('render-process-gone',{reason:details.reason,exitCode:details.exitCode}));
  win.webContents.on('did-finish-load',()=>startupTrace('did-finish-load'));
 }
 startupTrace('window-created');
 win.webContents.on('did-fail-load',(_event,code,description,url,isMainFrame)=>{
  if(isMainFrame && code!==-3){
   startupTrace('did-fail-load',{code,description});
   dialog.showErrorBox('Nocturne Notes',t('Не удалось загрузить интерфейс: ').trim());
   closeApproved=true;win.destroy();
  }
 });
 // Rendering is intentionally hidden until the project, styles and two frames
 // have been prepared in the renderer. ready-to-show alone can paint a blank
 // acrylic rectangle before the application interface exists.
 win.loadFile(path.join(__dirname,'index.html')).catch(error=>{
  startupTrace('load-file-error',{message:String(error.message).slice(0,500)});
  dialog.showErrorBox('Nocturne Notes',t('Ошибка загрузки приложения: ')+localError(error));
 });
 const firstFrameDeadline=setTimeout(()=>{
  if(win&&!win.isDestroyed()&&!rendererReady){
   startupTrace('first-frame-timeout');
   dialog.showErrorBox('Nocturne Notes', t("Интерфейс не смог запуститься. Попробуйте открыть приложение снова"));
   closeApproved=true;win.destroy();
  }
 },20000);
 win.on('closed',()=>clearTimeout(firstFrameDeadline));
 win.on('maximize',()=>win.webContents.send('app:window-state',true));
 win.on('unmaximize',()=>win.webContents.send('app:window-state',false));
 win.on('close',event=>{
  if(!closeApproved && !win.webContents.isDestroyed()){
   event.preventDefault();
   if(closePending)return;
   closePending=true;win.webContents.send('app:before-close');return;
  }
  if(!isWindowMaximized())prefs.bounds=win.getBounds();
  else if(alphaMode&&restoreBounds)prefs.bounds=restoreBounds;
  prefs.maximized=isWindowMaximized();
  try{writePrefs();}catch(error){
   // The user already confirmed exit and the DB is closed. Never leave an
   // unusable window with no open store because only preferences failed.
   console.error('Could not save window preferences:',error.message);
   dialog.showErrorBox('Nocturne Notes',t('Не удалось сохранить настройки'));
  }
 });
 const ownerWindow=win;
 win.webContents.on('render-process-gone',()=>void recoverRenderer(ownerWindow));
 win.webContents.on('did-start-navigation',(_event,_url,sameDocument,isMainFrame)=>{
  if(isMainFrame&&!sameDocument){rendererGeneration++;rendererReady=false;closePending=false;finishDraftDecision('cancel');pendingUnlock=null;}
 });
 win.on('closed',()=>{finishDraftDecision('cancel');stopCornerDrag();destroyTray();win=null;rendererReady=false;closePending=false;});
}
async function recoverRenderer(ownerWindow){
 if(win!==ownerWindow||ownerWindow.isDestroyed())return;
 hideMainWindow();
 if(recoveringRenderer){closeApproved=true;ownerWindow.destroy();return;}
 recoveringRenderer=true;rendererGeneration++;rendererReady=false;closePending=false;quitRequested=false;activateAfterClose=false;
 finishDraftDecision('cancel');pendingUnlock=null;lockReceipt=null;cancelImport();
 try{
  await cancelAttachmentJob(true);
  await waitForMaintenance();
  attachmentFiles.cleanupOpened();
  const owner=store;
  // The crashed renderer cannot acknowledge a save or a lock. Keep only
  // changes already handed to main and conceal protected data before reload.
  if(owner?.encrypted){
   const captured=await flushCapture(true).catch(()=>false);
   closeCapture();
   if(owner===store){owner.close();store=null;lockedPath=owner.path;}
   if(!captured)startupOpenError=t('Не удалось восстановить черновик быстрой заметки');
  }else if(owner)recovery.restore(owner);
  autoLock=null;lockInProgress=false;
  if(win===ownerWindow&&!ownerWindow.isDestroyed())await ownerWindow.loadFile(path.join(__dirname,'index.html'));
 }catch(error){
  dialog.showErrorBox('Nocturne Notes',localError(error));
  if(!ownerWindow.isDestroyed()){closeApproved=true;ownerWindow.destroy();}
 }finally{recoveringRenderer=false;}
}
function trustedSender(event){try{return !!win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&sameLocalFileURL(event.senderFrame.url,pathToFileURL(path.join(__dirname,'index.html')).href);}catch{return false;}}
function handler(name,fn){ipcMain.handle(name,async(event,arg)=>{try{
 if(!trustedSender(event)||!validIPC(name,arg)){
  if(name==='bootstrap')startupTrace('bootstrap-rejected',{senderURL:event.senderFrame?.url,expectedURL:pathToFileURL(path.join(__dirname,'index.html')).href});
  throw new Error(name==='update-notes'?'Слишком много данных для одной операции':'Недопустимый запрос');
 }
 if(lockInProgress)throw Error('Project is locking');
 if((attachmentJob||maintenanceJob)&&name!=='attachment-cancel'&&name!=='window-action')throw Error('Project is busy');
 if(autoLock&&!['lock-project','save-recovery-draft','update-note','update-notes','cancel-import','draft-decision'].includes(name))throw Error('Project is locking');
 if(autoLock&&['save-recovery-draft','update-note','update-notes'].includes(name)&&!(Array.isArray(arg)?arg:[arg]).every(n=>n?.id===autoLock.activeId))throw Error('Project is locking');
 const result=await fn(arg);
 if(name==='bootstrap')startupTrace('bootstrap-ok');
 return result;
 }catch(error){if(name==='bootstrap')startupTrace('bootstrap-error',{message:localError(error)});throw new Error(localError(error));}});}

function notifyMain(channel,data){if(win&&!win.isDestroyed()&&rendererReady)win.webContents.send(channel,data);}
function captureTrusted(e){return !!captureWindow&&!captureWindow.isDestroyed()&&e.sender===captureWindow.webContents&&e.senderFrame===e.sender.mainFrame&&sameLocalFileURL(e.senderFrame.url,pathToFileURL(path.join(__dirname,'capture.html')).href)&&captureSession?.owner===store;}
function closeCapture(){if(captureWindow&&!captureWindow.isDestroyed())captureWindow.destroy();}
function flushCapture(mask=false){
 if(!captureWindow||captureWindow.isDestroyed()||captureSession?.committed)return Promise.resolve(true);
 if(mask)captureWindow.hide();
 if(captureSession.flush)return captureSession.flush.promise;
 const s=captureSession,token=crypto.randomUUID();let resolve;
 const promise=new Promise(r=>{resolve=r;});
 const timer=setTimeout(()=>{if(s.flush?.token===token){s.flush=null;resolve(false);}},5000);
 s.flush={token,promise,resolve:ok=>{clearTimeout(timer);s.flush=null;resolve(ok);}};
 try{captureWindow.webContents.send('capture:flush',{token,mask});}catch{s.flush.resolve(false);}
 return promise;
}
function openCapture(){
 if(autoLock||lockReceipt||lockInProgress||importJob||transitionBusy||attachmentJob||closePending)return false;
 if(!store){showWindow();notifyMain('app:capture-unlock');return false;}
 if(captureWindow&&!captureWindow.isDestroyed()){captureWindow.show();captureWindow.focus();return true;}
 const draft=store.captureDraft()||{requestId:crypto.randomUUID(),revision:1,title:'',body:''};
 const w=new BrowserWindow({width:520,height:340,minWidth:390,minHeight:290,show:false,frame:false,autoHideMenuBar:true,title:(prefs.settings.language==='ru'?'Быстрая заметка':'Quick Capture')+' — Nocturne Notes',backgroundColor:prefs.settings.theme==='light'?'#f4f4f4':'#141414',webPreferences:{preload:path.join(__dirname,'capture-preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
 w.removeMenu();captureWindow=w;captureSession={owner:store,requestId:draft.requestId,draft,committed:false,flush:null};
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));w.webContents.on('will-navigate',e=>e.preventDefault());w.webContents.on('will-attach-webview',e=>e.preventDefault());
 w.on('ready-to-show',()=>{if(!autoLock&&!lockInProgress)w.show();});
 w.on('close',e=>{e.preventDefault();if(captureSession?.committed){closeCapture();return;}void flushCapture(false).then(ok=>{if(ok)closeCapture();else if(!autoLock&&!w.isDestroyed())w.show();});});
 w.on('closed',()=>{captureSession?.flush?.resolve(false);captureWindow=null;captureSession=null;});
 void w.loadFile(path.join(__dirname,'capture.html')).catch(()=>closeCapture());return true;
}
function installCaptureHandlers(){
 const guard=(name,fn)=>ipcMain.handle(name,async(e,d)=>{try{if(!captureTrusted(e))throw Error('Invalid capture sender');return await fn(d);}catch(error){throw new Error(localError(error));}});
 const validate=d=>{store._captureValidate(d);if(d.requestId!==captureSession.requestId||captureSession.committed)throw Error('Invalid capture request');};
 guard('capture:bootstrap',()=>({draft:captureSession.draft,language:prefs.settings.language,theme:prefs.settings.theme,project:isDraftPath(store.path)?'':path.basename(store.path,'.ns')}));
 guard('capture:draft',d=>{validate(d);return store.saveCaptureDraft(d);});
 guard('capture:save',d=>{if(autoLock||lockInProgress)throw Error('Project is locking');validate(d);const id=store.commitCapture(d,prefs.settings.language==='ru'?'Входящие':'Inbox',t('Новая заметка'));captureSession.committed=true;notifyMain('app:project-changed',projectData());return id;});
 guard('capture:discard',id=>{if(autoLock||lockInProgress||id!==captureSession.requestId)throw Error('Invalid capture request');store.discardCapture(id);captureSession.committed=true;return true;});
 ipcMain.on('capture:flushed',(e,d)=>{if(captureTrusted(e)&&captureSession.flush?.token===d?.token&&typeof d.ok==='boolean')captureSession.flush.resolve(d.ok);});
 ipcMain.on('capture:close',e=>{if(captureTrusted(e))captureWindow.close();});
}
function requestAutoLock(){
 if(!store?.encrypted||!rendererReady||autoLock||lockReceipt||!win||win.isDestroyed())return;
 const visible=win.isVisible()&&!win.isMinimized();
 // Conceal first; a lock never needs to deserialize every note body.
 hideMainWindow();if(captureWindow)captureWindow.hide();
 autoLock={token:crypto.randomUUID(),owner:store,activeId:null,visible};
 try{autoLock.activeId=maintenanceJob?.activeId||store.activeId();}catch{console.error('Could not read active note during lock');}
 cancelImport();
 if(pendingDraftDecision)finishDraftDecision('cancel');
 const request=autoLock;
 void Promise.all([cancelAttachmentJob(true),waitForMaintenance()]).then(()=>{
  if(autoLock===request)notifyMain('app:auto-lock',{token:request.token});
 });
}
async function waitForMaintenance(){await maintenanceJob?.done?.catch(()=>{});}
function withProjectMaintenance(owner,type,{destination,targetKey=null}={}){
 if(maintenanceJob||attachmentJob||captureWindow||autoLock||importJob||transitionBusy||store!==owner)throw Error('Project is busy');
 const identity=assertReplaceable(owner.path,false);
 if(!identity||identity.ino===0n)throw Error('Файл проекта изменился');
 const key=owner.password?Buffer.from(owner.password):null,target=targetKey?Buffer.from(targetKey):null;
 const job={activeId:owner.activeId(),projectId:owner.projectId(),revision:owner.revision(),done:null};
 maintenanceJob=job;transitionBusy=true;
 job.done=(async()=>{
  let detached=false,result,failure;
  try{
   owner.close();detached=true;
   result=await runMaintenance({type,destination,targetKey:target,file:owner.path,identity,key,projectId:job.projectId,revision:job.revision});
  }catch(error){failure=error;}
  try{
   if(detached){
    store=null;
    if(!sameIdentity(identity,owner.path))throw Error('Файл проекта изменился');
    const reopened=openProjectStore(owner.path,key);
    if(reopened.projectId()!==job.projectId||reopened.revision()!==job.revision){reopened.close();throw Error('Файл проекта изменился');}
    store=reopened;
   }
  }finally{key?.fill(0);target?.fill(0);if(maintenanceJob===job)maintenanceJob=null;transitionBusy=false;}
  if(failure)throw failure;
  return result;
 })();
 return job.done;
}
async function cancelAttachmentJob(releasePicker=false){
 const job=attachmentJob;
 if(!job)return;
 job.controller.abort();
 if(releasePicker&&job.phase==='dialog'){attachmentJob=null;return;}
 if(releasePicker)await job.done?.catch(()=>{});
}
function requireAttachmentNote(request){
 ensureProject();
 if(attachmentSession!==request.session||store.projectId()!==request.project||store.activeId()!==request.note)throw Error('ATTACHMENT_CANCELLED');
 return store;
}
async function makeStagedCopy(owner,temporary,password=owner.password){
 if(store!==owner||attachmentJob||maintenanceJob||autoLock||importJob||captureWindow)throw Error('Project is busy');
 if(!owner.db.prepare('SELECT 1 FROM attachment_blobs LIMIT 1').get()){
  owner.makeCopy(temporary,password);return;
 }
 await withProjectMaintenance(owner,'copy',{destination:temporary,targetKey:password});
 if(autoLock||!store||store.path!==owner.path)throw Error('Операция с проектом отменена');
}
async function saveProjectCopy(owner,target){
 if(sameFile(owner.path,target)||exists(target))throw Error('Файл проекта уже существует');
 return withProjectTempAsync(target,async tmp=>{
  await makeStagedCopy(owner,tmp);
  publishCopy(tmp,target);
 });
}
function runAttachmentAction(request,work){
 const owner=requireAttachmentNote(request);
 if(attachmentJob||transitionBusy||autoLock||importJob||closePending||captureWindow)throw Error('Project is busy');
 const job={controller:new AbortController(),owner,generation:rendererGeneration,phase:'dialog',done:null};
 attachmentJob=job;
 const check=()=>{
  if(job.controller.signal.aborted||attachmentJob!==job||store!==owner||autoLock||
   job.generation!==rendererGeneration||owner.activeId()!==request.note)throw Error('ATTACHMENT_CANCELLED');
 };
 job.done=(async()=>{
  try{return await work(job,check);}
  finally{if(attachmentJob===job)attachmentJob=null;}
 })();
 return job.done;
}
async function addNoteAttachments(request){
 return runAttachmentAction(request,async(job,check)=>{
  if(job.owner.noteReadOnly(request.note))throw Error('Заметка доступна только для чтения');
  let files=request.paths;
  if(!files){
   const choice=await dialog.showOpenDialog(win,{title:t('Прикрепить файлы'),properties:['openFile','multiSelections']});
   if(choice.canceled)return null;
   files=choice.filePaths;
  }
  check();job.phase='transfer';
  const result=[];
  for(const [index,file] of files.entries()){
   if(job.controller.signal.aborted)break;
   const name=path.basename(file);
   notifyMain('app:attachment-progress',{project:request.project,session:request.session,note:request.note,index:index+1,total:files.length});
   try{
    if(!path.isAbsolute(file)||sameFile(file,job.owner.path))throw Error('ATTACHMENT_INVALID_FILE');
    const added=await attachments.addFile(job.owner,request.note,file,job.controller.signal);
    result.push({name,added,message:added?'':t('Этот файл уже прикреплен к заметке')});
   }catch(error){
    result.push({name,added:false,message:localError(error)});
   }
  }
  if(attachmentJob!==job||store!==job.owner||autoLock||job.generation!==rendererGeneration)return null;
  return {...attachments.list(job.owner.db,request.note),result,cancelled:job.controller.signal.aborted};
 });
}
async function exportNoteAttachment(request,open){
 return runAttachmentAction(request,async(job,check)=>{
  const blob=attachments.attachment(job.owner.db,request.note,request.file);
  if(open&&!attachmentFiles.canOpen(blob.name))throw Error('ATTACHMENT_SAVE_ONLY');
  if(job.owner.encrypted&&request.confirmPlaintext!==true)throw Error('Недопустимый запрос');
  let destination;
  if(!open){
   const choice=await dialog.showSaveDialog(win,{title:t('Сохранить вложение'),defaultPath:attachments.nameForFile(blob.name)});
   if(choice.canceled||!choice.filePath)return null;
   destination=choice.filePath;
   if(sameFile(destination,job.owner.path)||withinDraftDirectory(draftDirectory(),destination))throw Error('ATTACHMENT_INVALID_FILE');
  }
  check();job.phase='transfer';
  if(open){
   const file=await attachmentFiles.prepareOpen(job.owner.db,blob,job.controller.signal);
   check();
   if(await shell.openPath(file))throw Error('ATTACHMENT_OPEN_FAILED');
   check();
  }else await attachmentFiles.saveTo(job.owner.db,blob,destination,job.controller.signal);
  return true;
 });
}
function applyShortcuts(next,previous=null){
 globalShortcut.unregisterAll();
 try{
  for(const [enabled,key,fn] of [[next.showShortcut,next.showAccelerator,toggleMainWindow],[next.captureShortcut,next.captureAccelerator,()=>{try{openCapture();}catch(e){dialog.showErrorBox('Nocturne Notes',localError(e));}}]])if(enabled&&!globalShortcut.register(key,fn))throw Error('Не удалось зарегистрировать горячую клавишу: '+key);
 }catch(e){globalShortcut.unregisterAll();if(previous){try{applyShortcuts(previous);}catch{}}throw e;}
}
async function importRequest(options){
 ensureV3();if(autoLock||importJob||captureWindow||transitionBusy)throw Error('Project is busy');
 const owner=store;
 /** @type {ImportJob} */
 const job={owner,token:crypto.randomUUID(),phase:'picker',cancelled:false};
 importJob=job;
 const ru=prefs.settings.language==='ru';
 try{
  const choice=await dialog.showOpenDialog(win,{title:ru?'Импорт':'Import',properties:options.mode==='folder'?['openDirectory']:['openFile','multiSelections'],...(options.mode==='files'?{filters:[{name:ru?'Текстовые файлы и документы Word':'Text and Word documents',extensions:['txt','docx']}]}:{})});
  if(choice.canceled||job.cancelled||importJob!==job||store!==owner||autoLock)return null;
  job.plan=services.listTxt(choice.filePaths,options.mode,options.mode==='folder'?null:options.folderId);
  job.phase='preview';return {token:job.token,count:job.plan.files.length,bytes:job.plan.bytes,skipped:job.plan.skipped};
 }finally{if(importJob===job&&job.phase!=='preview')importJob=null;}
}
async function commitImport(token){
 const job=importJob;if(!job||job.token!==token||job.phase!=='preview'||!job.plan||job.cancelled||store!==job.owner||autoLock)throw Error('Invalid import request');
 job.phase='running';
 try{
  const result=await services.importTxt(job.owner,job.plan,{choice:'auto',stopped:()=>job.cancelled||store!==job.owner||!!autoLock,progress:data=>notifyMain('app:import-progress',data)});
  return {...result,error:result.error?localError(result.error):null,project:autoLock?null:projectData()};
 }finally{if(importJob===job)importJob=null;}
}
function cancelImport(){if(importJob){importJob.cancelled=true;if(importJob.phase!=='running')importJob=null;}return true;}
async function chooseBackupDirectory(){
 const result=await dialog.showOpenDialog(win,{title:prefs.settings.language==='ru'?'Каталог резервных копий':'Backup folder',properties:['openDirectory','createDirectory']});
 if(result.canceled||autoLock)return null;const dir=services.safeDir(result.filePaths[0]);
 if(withinDraftDirectory(draftDirectory(),dir))throw Error('Choose a different backup directory');
 const old=prefs.backupDirectory;prefs.backupDirectory=dir;try{writePrefs();}catch(e){prefs.backupDirectory=old;throw e;}return dir;
}
function backupHistory(owner){const key=services.backupIdentity(owner.path);if(!key)throw Error('Cannot identify project');const manifest=prefs.backupManifest||{};return {key,entries:Array.isArray(manifest[key])?manifest[key]:[]};}
async function backupNow(manual){
 ensureV3();if(autoLock||importJob||captureWindow||transitionBusy)throw Error('Project is busy');
 const owner=store;if(!manual&&(!prefs.settings.backupEnabled||isDraftPath(owner.path)))return null;
 if(owner.captureHasData()){if(!manual)return null;throw Error('Finish or discard the Quick Capture draft before backup');}
 if(!prefs.backupDirectory){if(!manual||!await chooseBackupDirectory())return null;}
 if(owner!==store||autoLock||lockInProgress||importJob||captureWindow||transitionBusy)return null;
 const {key,entries}=backupHistory(owner),last=entries.at(-1);
 if(!manual&&last&&prefs.settings.backupChangedOnly&&last.revision===owner.revision())return null;
 const entry=await services.backupProject(owner,prefs.backupDirectory,target=>saveProjectCopy(owner,target));
 prefs.backupManifest={...(prefs.backupManifest||{}),[key]:[...entries,entry]};writePrefs();
 const kept=[...prefs.backupManifest[key]];while(kept.length>prefs.settings.backupRetention){const candidate=kept[0];try{if(!services.deleteOwnedBackup(candidate,prefs.backupDirectory))break;kept.shift();}catch{break;}}
 prefs.backupManifest[key]=kept;writePrefs();return {at:entry.at,file:entry.file};
}
async function checkUpdates(manual){
 if(!manual&&prefs.settings.updateMode==='off')return null;
 lastUpdateCheck=Date.now();const result=await services.checkUpdate(appVersion,isPortable);latestUpdate=result;
 if(!manual&&result.available&&result.tag!==prefs.skippedUpdate&&store&&!autoLock&&!lockReceipt)notifyMain('app:update-available',result);
 return result;
}
function startServices(){
 try{applyShortcuts(prefs.settings);}catch(e){dialog.showErrorBox('Nocturne Notes',localError(e));}
 powerMonitor.on('lock-screen',()=>{if(prefs.settings.lockScreen)requestAutoLock();});
 powerMonitor.on('suspend',()=>{if(prefs.settings.idleLock)requestAutoLock();});
 lockIdleTimer=setInterval(()=>{const idle=Math.min(powerMonitor.getSystemIdleTime(),Math.max(0,Math.floor((Date.now()-lastUserActivityAt)/1000)));if(prefs.settings.idleLock&&store?.encrypted&&idle>=prefs.settings.idleMinutes*60)requestAutoLock();},1000);
 serviceTimer=setInterval(()=>{
  if(!rendererReady||!store||autoLock||lockReceipt||lockInProgress||importJob||captureWindow||transitionBusy||closePending)return;
  const now=Date.now(),s=prefs.settings;
  if(s.backupEnabled&&prefs.backupDirectory&&!isDraftPath(store.path)&&now-lastBackupRequest>=60000){lastBackupRequest=now;try{const last=backupHistory(store).entries.at(-1);if(!last||now-last.at>=s.backupHours*3600000)notifyMain('app:backup-due');}catch{}}
  if(s.updateMode!=='off'&&(!lastUpdateCheck||s.updateMode==='daily'&&now-lastUpdateCheck>=86400000))void checkUpdates(false).catch(e=>console.warn('Update check:',e.message));
 },30000);
}

function installHandlers(){
 installCaptureHandlers();
 ipcMain.on('app:lock-complete',(event,token)=>{if(trustedSender(event)&&lockReceipt?.token===token){const visible=lockReceipt.visible;lockReceipt=null;if(visible)showWindow();}});
 handler('capture-open',openCapture);
 handler('import-txt',importRequest);
 handler('commit-import',commitImport);
 handler('cancel-import',cancelImport);
 handler('backup-directory',chooseBackupDirectory);
 handler('backup-now',backupNow);
 handler('check-update',()=>checkUpdates(true));
 handler('open-update',()=>{if(!latestUpdate?.available)return false;return shell.openExternal(latestUpdate.url).then(()=>true);});
 handler('update-skip',tag=>{if(latestUpdate?.tag!==tag)return false;prefs.skippedUpdate=tag;writePrefs();return true;});
 // Win32 shaped corners are not clickable outside their real silhouette.
 // Invisible inner-corner handles initiate a mouse-captured resize without
 // adding pixels outside the rounded window.
 ipcMain.on('app:corner-resize',(event,request)=>{
  if(!isWin||!trustedSender(event))return;
  if(!request||typeof request!=='object')return;
  if(request.phase==='end'){applyCornerMove();stopCornerDrag();return;}
  if(isWindowMaximized()||win.isFullScreen()||cornerMode==='native')return;
  if(request.phase==='start'){
   if(!resizeDirections.includes(request.corner))return;
   if(cornerMode==='shape'&&request.corner.length!==2)return;
   const bounds=win.getBounds(),point=screen.getCursorScreenPoint();
   const d=request.corner;
   const targetX=d.includes('e')?bounds.x+bounds.width:bounds.x;
   const targetY=d.includes('s')?bounds.y+bounds.height:bounds.y;
   if((d.includes('e')||d.includes('w'))&&Math.abs(point.x-targetX)>36)return;
   if((d.includes('s')||d.includes('n'))&&Math.abs(point.y-targetY)>36)return;
   if(point.x<bounds.x-36||point.x>bounds.x+bounds.width+36||point.y<bounds.y-36||point.y>bounds.y+bounds.height+36)return;
   stopCornerDrag();cornerDrag={corner:request.corner,start:point,bounds,appliedAt:-Infinity,point:null};
   return;
  }
  if(request.phase==='move'&&cornerDrag){
   queueCornerMove(screen.getCursorScreenPoint());
  }
 });
 ipcMain.on('app:renderer-ready',event=>{
  if(!trustedSender(event)||rendererReady){
   if(!rendererReady)startupTrace('renderer-ready-rejected',{senderURL:event.senderFrame?.url,expectedURL:pathToFileURL(path.join(__dirname,'index.html')).href});
   return;
  }
  rendererReady=true;
  if(prefs.maximized&&!isWindowMaximized())toggleMaximize();
  updateWindowRegion();
  win.show();
  startupTrace('window-shown',{visible:win.isVisible(),minimized:win.isMinimized()});
  if(pendingExternal)win.webContents.send('app:external-open');
  const shownAt=performance.now();
  const metrics={electronVersion:process.versions.electron,resizeMode:'coalesced',electronProcessToShownMs:Math.round(shownAt-processStartedAt),
   backendReadyMs:Math.round(backendReadyAt-processStartedAt),
   windowCreatedToShownMs:Math.round(shownAt-firstWindowCreatedAt),cornerMode};
  // The Portable launcher unpacks BEFORE main.js runs. These diagnostics let
  // us separate its cost from Electron/renderer startup in the next test.
  fs.writeFile(path.join(app.getPath('userData'),'startup-timing.json'),JSON.stringify(metrics,null,2),()=>{});
 });
 handler('bootstrap',()=>{
  const openError=startupOpenError;startupOpenError=null;
  return {project:projectData(),pendingOpen:lockedRequest(),sidebarCollapsed:!!prefs.sidebarCollapsed,recent:prefs.recent.filter(exists),settings:{...prefs.settings},version:appVersion,openError};
 });
 handler('update-settings',updates=>{
  const old=prefs.settings,next=safeSettings({...old,...updates});
  if(JSON.stringify(old)!==JSON.stringify(next)){
   applyShortcuts(next,old);prefs.settings=next;
   if((old.minimizeToTray!==next.minimizeToTray||old.language!==next.language)&&!syncTray()){
    prefs.settings=old;applyShortcuts(old);syncTray();throw new Error('Не удалось создать значок в трее');
   }
   try{writePrefs();}
   catch(error){
    prefs.settings=old;applyShortcuts(old);
    if(old.minimizeToTray!==next.minimizeToTray||old.language!==next.language)syncTray();
    throw error;
   }
   if(old.spellcheckEnabled!==next.spellcheckEnabled)configureSpellchecker();
   nativeTheme.themeSource=next.theme;
  }
  return {...prefs.settings};
 });
 handler('save-recovery-draft',note=>{
  ensureProject();
  if(store.encrypted)store.saveProtectedRecovery(note);
  else recovery.save(store.path,note,store.editableNote(note.id,note.editGeneration));
  return true;
 });
 handler('draft-decision',({token,choice})=>{
  if(!pendingDraftDecision||pendingDraftDecision.token!==token)throw new Error('Недопустимый запрос');
  finishDraftDecision(choice);return true;
 });
 handler('create-project',()=>transition(async()=>await confirmDraftLeave()?createDraft():null));
 handler('open-project',()=>transition(async()=>{
  const answer=await dialog.showOpenDialog(win,{title:t("Открыть проект Nocturne Notes"),properties:['openFile'],filters:[{name:'Nocturne Notes',extensions:['ns']}]});
  return answer.canceled?null:openWithDraft(answer.filePaths[0]);
 }));
 handler('open-recent',p=>transition(async()=>{
  if(typeof p!=='string'||!prefs.recent.includes(p)||!exists(p))throw new Error('Файл проекта не найден');
  return openWithDraft(p);
 }));
 handler('open-external',()=>transition(async()=>{const file=pendingExternal;pendingExternal=null;return file?openWithDraft(file):null;}));
 handler('save-project',async()=>{
  ensureProject();
  if(projectData().isDraft)return saveAs();
  return {path:store.path,name:projectData().name};
 });
 handler('save-project-as',saveAs);
 handler('optimize-project',()=>{
  ensureProject();
  if(isDraftPath(store.path))throw Error('Сначала сохраните проект');
  return withProjectMaintenance(store,'optimize');
 });
 handler('attachment-list',request=>attachments.list(requireAttachmentNote(request).db,request.note));
 handler('attachment-add',addNoteAttachments);
 handler('attachment-open',request=>exportNoteAttachment(request,true));
 handler('attachment-save',request=>exportNoteAttachment(request,false));
 handler('attachment-remove',request=>attachments.remove(requireAttachmentNote(request),request.note,request.file));
 handler('attachment-cancel',async()=>{await cancelAttachmentJob();return true;});
 handler('editor-clipboard',({action,suggestion})=>{
  ensureProject();
  if(action!=='copy'&&store.noteReadOnly(store.activeId()))return;
  if(action==='spelling'){
   if(editorSuggestions.includes(suggestion))win.webContents.replaceMisspelling(suggestion);
   editorSuggestions=[];
  }else win.webContents[action]();
 });
 handler('unlock-project',({token,password})=>transition(async()=>{
  if(!pendingUnlock||pendingUnlock.token!==token)throw new Error('Недопустимый запрос');
  const request=pendingUnlock,key=keyBytes(password);
  try{const project=await openWithMigration(request.file,key,request);if(!project)clearPending(token);return project;}
  finally{key.fill(0);}
 }));
 handler('cancel-unlock',token=>{clearPending(token);return true;});
 handler('protect-project',async password=>{
  ensureProject();if(store.encrypted)throw new Error('Недопустимый запрос');
  const key=keyBytes(password);try{return await changeProtection(key);}finally{key.fill(0);}
 });
 handler('change-password',async({current,password})=>{
  ensureProject();const old=keyBytes(current),key=keyBytes(password);
  try{if(!store.verifyPassword(old))throw new Error('Неверный пароль');return await changeProtection(key);}
  finally{old.fill(0);key.fill(0);}
 });
 handler('remove-protection',async password=>{
  ensureProject();const old=keyBytes(password);
  try{if(!store.verifyPassword(old))throw new Error('Неверный пароль');return await changeProtection(null);}
  finally{old.fill(0);}
 });
 handler('lock-project',async()=>{
  ensureProject();if(!store.encrypted)throw new Error('Недопустимый запрос');
  const owner=store;lockInProgress=true;
  try{
   if(captureWindow&&!await flushCapture(true))throw Error('Quick Capture recovery failed');
   if(store!==owner)throw Error('Project changed during lock');
   closeCapture();const receipt=autoLock;const file=owner.path;owner.close();store=null;lockedPath=file;pendingUnlock=null;autoLock=null;lockReceipt=receipt;
   if(!attachmentFiles.cleanupOpened())notifyMain('app:attachment-cleanup');
   return {project:projectData(),request:lockedRequest(),autoToken:receipt?.token};
  }finally{lockInProgress=false;}
 });
 handler('create-note',folderId=>{ensureV3();return store.addNote('',folderId??null);});
 handler('set-note-read-only',({id,readOnly})=>{
  ensureV3();store.setNoteReadOnly(id,readOnly);cleanupDeletedRecovery(id);return projectData();
 });
 handler('update-note',n=>{
  ensureProject();const [saved]=store.updateNotes([n]);
  if(!store.encrypted){try{recovery.remove(store.path,n.id);}catch(e){console.warn('Recovery cleanup failed:',e.message);}}
  return saved;
 });
 handler('update-notes',notes=>{
  ensureProject();const saved=store.updateNotes(notes);
  if(!store.encrypted)for(const n of saved){try{recovery.remove(store.path,n.id);}catch(e){console.warn('Recovery cleanup failed:',e.message);}}
  return saved;
 });
 handler('select-note',id=>{ensureProject();store.selectNote(id);return true;});
 handler('delete-note',id=>{ensureProject();const snapshot=store.trashNote(id,projectLocale());cleanupDeletedRecovery(id);return projectData(snapshot);});
 handler('duplicate-note',id=>{ensureProject();return projectData(store.duplicateNote(id,t(' — копия'),projectLocale()));});
 handler('set-note-pinned',({id,pinned})=>{ensureProject();return projectData(store.setPinned(id,pinned,projectLocale()));});
 handler('list-trash',()=>{ensureProject();return store.listTrash();});
 handler('restore-trash',id=>{
  ensureProject();
  // Clear a stale plaintext recovery before restoring the live row, so a
  // failed cleanup cannot let it overwrite the restored note on next open.
  if(!store.encrypted&&store.listTrash().some(n=>n.id===id))recovery.remove(store.path,id);
  return projectData(store.restoreTrash(id,projectLocale()));
 });
 handler('purge-trash',id=>{ensureProject();store.purgeTrash(id);return true;});
 handler('always-on-top',value=>{if(typeof value==='boolean')win.setAlwaysOnTop(value);return win.isAlwaysOnTop();});
 handler('reorder-notes',ids=>{ensureProject();store.reorder(ids);return true;});

 handler('create-folder',name=>{ensureV3();store.createFolder(name);return projectData();});
 handler('rename-folder',({id,name})=>{ensureV3();store.renameFolder(id,name);return projectData();});
 handler('delete-folder',id=>{
  ensureV3();
  const ids=store.noteIdsInFolder(id),snapshot=store.deleteFolder(id,projectLocale());
  for(const noteId of ids)cleanupDeletedRecovery(noteId);
  return projectData(snapshot);
 });
 handler('set-folder-expanded',({id,expanded})=>{ensureV3();store.setFolderExpanded(id,expanded);return projectData();});
 handler('reorder-folders',ids=>{ensureV3();store.reorderFolders(ids);return projectData();});
 handler('create-tag',name=>{ensureV3();store.createTag(name);return projectData();});
 handler('create-tags',names=>{ensureV3();const tags=store.createTags(names);return {tags,project:projectData()};});
 handler('rename-tag',({id,name})=>{ensureV3();store.renameTag(id,name);return projectData();});
 handler('delete-tag',id=>{ensureV3();store.deleteTag(id);return projectData();});
 handler('set-note-tags',({id,tagIds})=>{ensureV3();store.setNoteTags(id,tagIds);return projectData();});
 handler('move-note',({id,folderId})=>{ensureV3();store.moveNote(id,folderId);return projectData();});
 handler('set-sort',({mode,direction})=>{ensureV3();store.setSort(mode,direction);return projectData();});
 handler('reorder-pinned',ids=>{ensureV3();store.reorderPinned(ids);return projectData();});

 handler('set-sidebar',v=>{const old=prefs.sidebarCollapsed;const next=!!v;if(old===next)return true;prefs.sidebarCollapsed=next;try{writePrefs();}catch(e){prefs.sidebarCollapsed=old;throw new Error('Не удалось сохранить настройки',{cause:e});}return true;});
 handler('export-note',async({id,format,confirmPlaintext})=>{
  ensureProject();const owner=store;if(store.encrypted&&confirmPlaintext!==true)throw new Error('Требуется подтверждение экспорта');const note=store.noteContent(id);
  if(!note)throw new Error('Заметка не найдена');
  if(!['txt','html','md'].includes(format))throw new Error('Недопустимый формат');
  const title=note.title===''?(prefs.settings.language==='ru'?'Новая заметка':'New note'):note.title;
  const result=await dialog.showSaveDialog(win,{title:t("Экспорт заметки"),defaultPath:`${services.exportBaseName(title,t("Проект"))}.${format}`,filters:[{name:format.toUpperCase(),extensions:[format]}]});
  if(result.canceled||store!==owner||autoLock)return null;
  const body=format==='html'?exportHTML(title,note.html):(format==='md'?htmlToMarkdown(note.html):noteToText(note.html));
  if(sameFile(result.filePath,store.path)||path.extname(result.filePath).toLowerCase()==='.ns')throw new Error('Выберите другое имя файла');
  fs.writeFileSync(result.filePath,body,'utf8');return result.filePath;
 });
 handler('window-action',action=>{
  if(action==='minimize')win.minimize();
  if(action==='maximize')toggleMaximize();
  if(action==='close')win.close();
  return true;
 });
 handler('get-window-state',()=>isWindowMaximized());
 handler('get-recent',()=>prefs.recent.filter(exists));
 ipcMain.on('app:ready-to-close',async(event,ok)=>{
  if(!trustedSender(event)||!closePending||typeof ok!=='boolean'||pendingDraftDecision)return;
  try{
   if(ok!==true||transitionBusy||importJob||autoLock||captureWindow){quitRequested=false;showWindow();return;}
   if(!quitRequested&&prefs.settings.minimizeToTray&&tray&&!tray.isDestroyed()){
    stopCornerDrag();if(!activateAfterClose)hideMainWindow();return;
   }
   if(!await confirmDraftLeave()){quitRequested=false;showWindow();return;}
   finishDraftExit();closeApproved=true;win.close();
  }catch(error){quitRequested=false;if(win&&!win.isDestroyed())showWindow();dialog.showErrorBox('Nocturne Notes',localError(error));}
  finally{const activate=activateAfterClose;activateAfterClose=false;closePending=false;if(activate&&!quitRequested&&!closeApproved)showWindow();if(pendingExternal&&win&&!win.isDestroyed()&&!closeApproved)win.webContents.send('app:external-open');}
 });
}
async function saveAs(){
 ensureProject();if(captureWindow||importJob||autoLock)throw Error('Project is busy');const owner=store;
 const old=store.path;
 const result=await dialog.showSaveDialog(win,{title:t("Сохранить проект Nocturne Notes"),defaultPath:projectData().isDraft?t("Новый проект.ns"):path.basename(old),filters:[{name:t("Проект Nocturne Notes"),extensions:['ns']}]});
 if(result.canceled||owner!==store||autoLock||captureWindow)return null;
 let target=result.filePath;
 if(path.extname(target).toLowerCase()!=='.ns')target+='.ns';
 if(withinDraftDirectory(draftDirectory(),target))throw new Error('Выберите другое расположение проекта');
 if(sameFile(target,old))return {path:old,name:projectData().name};
 if(exists(target))throw new Error('Нельзя перезаписать существующий проект');
 try{await saveProjectCopy(store,target);}
 catch(e){if(['EBUSY','EPERM','EACCES'].includes(e.code))throw new Error('Проект уже открыт или заблокирован');throw e;}
 return changeProject(target,store.password);
}
if(ownsInstance){
app.on('second-instance',(_event,argv,cwd)=>{const file=launchFile(argv,cwd);if(file)pendingExternal=file;showWindow();if(pendingExternal&&rendererReady&&win&&!win.isDestroyed())win.webContents.send('app:external-open');});
app.whenReady().then(()=>{
 backendReadyAt=performance.now();
 startupTrace('app-ready');
 session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 if(isWin)app.setAppUserModelId(isPortable?'com.nocturnenotes.portable':'com.nocturnenotes');
 recovery=new RecoveryStore(path.join(app.getPath('userData'),'recovery'));readPrefs();nativeTheme.themeSource=prefs.settings.theme;initProject();
 try{attachmentFiles.cleanupPrevious(app.getPath('userData'));}catch{console.warn('Attachment temporary cleanup failed');}
 startupTrace('project-initialized',{hasProject:!!store||!!lockedPath,launchArgument:!!launchFile(process.argv),draft:!!store&&isDraftPath(store.path)});
 installHandlers();
 if(!syncTray()){prefs.settings.minimizeToTray=false;writePrefs();}
 makeWindow();startServices();
 app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0){closeApproved=false;makeWindow();syncTray();}else showWindow();});
}).catch(error=>{startupTrace('startup-error',{message:localError(error)});dialog.showErrorBox('Nocturne Notes',t('Не удалось запустить приложение')+'\n'+localError(error));app.quit();});
app.on('will-quit',()=>{attachmentFiles.cleanupOpened();globalShortcut.unregisterAll();clearInterval(serviceTimer);clearInterval(lockIdleTimer);});
app.on('before-quit',event=>{
 if(win&&!win.isDestroyed()&&!closeApproved){event.preventDefault();requestQuit();}
});
app.on('window-all-closed',()=>{if(store){store.close();store=null;}if(process.platform!=='darwin')app.quit();});

}

}
