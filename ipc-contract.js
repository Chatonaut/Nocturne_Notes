'use strict';
// @ts-check
/** @typedef {import('./types/contracts').NotePayload} NotePayload */
/** @typedef {import('./types/contracts').SettingsPatch} SettingsPatch */
const MAX_HTML=5_000_000,MAX_TITLE=250;
const MAX_BATCH_UNITS=32*1024*1024,MAX_BATCH_NOTES=10_000;
/** @param {unknown} v @returns {v is Record<string,unknown>} */
function object(v){return !!v&&typeof v==='object'&&!Array.isArray(v);}
/** @param {unknown} v @returns {v is string} */
function id(v){return typeof v==='string'&&v.length>0&&v.length<=250&&!/[\u0000-\u001f]/.test(v);}
/** @param {unknown} v @returns {v is NotePayload} */
function note(v){return object(v)&&id(v.id)&&typeof v.title==='string'&&v.title.length<=MAX_TITLE&&typeof v.html==='string'&&v.html.length<=MAX_HTML&&
 (v.editGeneration===undefined||typeof v.editGeneration==='number'&&Number.isSafeInteger(v.editGeneration)&&v.editGeneration>=0);}
/** @param {unknown} v @param {number} [units] @param {number} [maxNotes] @returns {v is NotePayload[]} */
function noteBatch(v,units=MAX_BATCH_UNITS,maxNotes=MAX_BATCH_NOTES){
 if(!Array.isArray(v)||!v.length||v.length>maxNotes)return false;
 const ids=new Set();
 for(const entry of v){
  if(!note(entry)||ids.has(entry.id))return false;
  units-=entry.id.length+entry.title.length+entry.html.length;
  if(units<0)return false;
  ids.add(entry.id);
 }
 return true;
}
/** @param {unknown} v @returns {v is SettingsPatch} */
function settings(v){
 if(!object(v))return false;
 for(const [k,x] of Object.entries(v)){
  if(['minimizeToTray','restoreLastProject','showNoteTitle','showFolderCounts','attachmentButton','formatToolbarEnabled','saveIndicatorsEnabled','spellcheckEnabled','wordCount','autoLink','idleLock','lockScreen','showShortcut','captureShortcut','backupEnabled','backupChangedOnly'].includes(k)){if(typeof x!=='boolean')return false;}
  else if(['fontSize','titleSize','lineHeight','autosaveMs','sidebarWidth','idleMinutes','backupHours','backupRetention'].includes(k)){if(typeof x!=='number'||!Number.isFinite(x))return false;}
  else if(k==='showAccelerator'||k==='captureAccelerator'){if(typeof x!=='string'||!/^(?:(?:Ctrl|Alt|Shift)\+){1,3}[A-Z0-9]$/i.test(x))return false;}
  else if(k==='updateMode'){if(x!=='off'&&x!=='launch'&&x!=='daily')return false;}
  else if(k==='theme'){if(x!=='dark'&&x!=='light')return false;}
  else if(k==='language'){if(x!=='en'&&x!=='ru')return false;}
  else if(k==='editorFont'){if(typeof x!=='string'||!['segoe','arial','calibri','verdana','tahoma','georgia','times'].includes(x))return false;}
  else return false;
 }
 return true;
}
/** @param {unknown} v @returns {v is string} */
function password(v){return typeof v==='string'&&v.length>0&&Buffer.byteLength(v,'utf8')<=4096;}
/** @param {unknown} v @returns {v is string} */
function newPassword(v){return password(v)&&[...v].length>=8;}
/** @param {string} channel @param {unknown} value */
function valid(channel,value){
 switch(channel){
  case 'update-note':case 'save-recovery-draft':return note(value);
  case 'set-note-pinned':return object(value)&&id(value.id)&&typeof value.pinned==='boolean';
  case 'set-note-read-only':return object(value)&&id(value.id)&&typeof value.readOnly==='boolean';
  case 'editor-clipboard':return object(value)&&(
   typeof value.action==='string'&&['cut','copy','paste'].includes(value.action)&&value.suggestion===undefined||
   value.action==='spelling'&&typeof value.suggestion==='string'&&value.suggestion.length>0&&value.suggestion.length<=120);
  case 'attachment-list':return object(value)&&id(value.project)&&id(value.session)&&id(value.note);
  case 'attachment-add':return object(value)&&id(value.project)&&id(value.session)&&id(value.note)&&
   (value.paths===undefined||Array.isArray(value.paths)&&value.paths.length>0&&value.paths.length<=128&&
    value.paths.every(p=>typeof p==='string'&&p.length>0&&p.length<=32767&&!p.includes('\u0000')));
  case 'attachment-open':case 'attachment-save':case 'attachment-remove':
   return object(value)&&id(value.project)&&id(value.session)&&id(value.note)&&id(value.file)&&
    (value.confirmPlaintext===undefined||typeof value.confirmPlaintext==='boolean');
  case 'attachment-cancel':case 'optimize-project':return value===undefined;

  case 'create-tags':return Array.isArray(value)&&value.length>=1&&value.length<=20&&value.every(name=>typeof name==='string'&&name.length>0&&name.length<=256&&!/[\u0000-\u001f]/.test(name));
  case 'create-folder':case 'create-tag':return typeof value==='string'&&value.length>0&&value.length<=256&&!/[\u0000-\u001f]/.test(value);
  case 'rename-folder':case 'rename-tag':return object(value)&&id(value.id)&&typeof value.name==='string'&&value.name.length>0&&value.name.length<=256&&!/[\u0000-\u001f]/.test(value.name);
  case 'delete-folder':case 'delete-tag':return id(value);
  case 'set-folder-expanded':return object(value)&&id(value.id)&&typeof value.expanded==='boolean';
  case 'reorder-folders':case 'reorder-pinned':return Array.isArray(value)&&value.length<=10000&&value.every(id)&&new Set(value).size===value.length;
  case 'set-note-tags':return object(value)&&id(value.id)&&Array.isArray(value.tagIds)&&value.tagIds.length<=20&&value.tagIds.every(id)&&new Set(value.tagIds).size===value.tagIds.length;
  case 'move-note':return object(value)&&id(value.id)&&(value.folderId===null||id(value.folderId));
  case 'set-sort':return object(value)&&typeof value.mode==='string'&&['manual','title','created','updated'].includes(value.mode)&&typeof value.direction==='string'&&['asc','desc'].includes(value.direction);
  case 'draft-decision':return object(value)&&id(value.token)&&['save','discard','cancel'].some(x=>x===value.choice);
  case 'update-notes':return noteBatch(value);
  case 'update-settings':return settings(value);
  case 'select-note':case 'delete-note':case 'duplicate-note':case 'restore-trash':return id(value);
  case 'purge-trash':return value===null||id(value);
  case 'reorder-notes':return Array.isArray(value)&&value.length<=MAX_BATCH_NOTES&&value.every(id)&&new Set(value).size===value.length;
  case 'open-recent':return typeof value==='string'&&value.length>0&&value.length<=32767&&!value.includes('\0');
  case 'always-on-top':return value===undefined||typeof value==='boolean';
  case 'set-sidebar':return typeof value==='boolean';
  case 'window-action':return value==='minimize'||value==='maximize'||value==='close';
  case 'export-note':return object(value)&&id(value.id)&&['txt','html','md'].some(x=>x===value.format)&&(value.confirmPlaintext===undefined||typeof value.confirmPlaintext==='boolean');
  case 'protect-project':return newPassword(value);
  case 'remove-protection':return password(value);
  case 'change-password':return object(value)&&password(value.current)&&newPassword(value.password);
  case 'unlock-project':return object(value)&&id(value.token)&&password(value.password);
  case 'cancel-unlock':return id(value);
  case 'lock-project':case 'open-external':return value===undefined;
  case 'import-txt':return object(value)&&(value.mode==='files'||value.mode==='folder')&&(value.encoding==='auto'||value.encoding==='windows-1251')&&(value.folderId===null||id(value.folderId));
  case 'commit-import':return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  case 'backup-now':return typeof value==='boolean';
  case 'update-skip':return typeof value==='string'&&/^v?\d+\.\d+\.\d+$/.test(value);
  case 'backup-directory':case 'cancel-import':case 'capture-open':case 'check-update':case 'open-update':return value===undefined;
  case 'create-note':return value===undefined||value===null||id(value);
  case 'bootstrap':case 'create-project':case 'open-project':case 'save-project':case 'save-project-as':case 'list-trash':case 'get-window-state':case 'get-recent':return value===undefined;
  default:return false;
 }
}
/** Compare only equivalent URL spellings, never filesystem aliases or other origins.
 * @param {unknown} actual @param {unknown} expected */
function sameLocalFileURL(actual,expected){
 if(typeof actual!=='string'||typeof expected!=='string'||!actual.startsWith('file://')||!expected.startsWith('file://'))return false;
 if(/[?#]/.test(actual)||/[?#]/.test(expected))return false;
 /** @param {string} url */
 const normalize=url=>url.replace(/%([0-9a-f]{2})/gi,(_escape,hex)=>{
  const char=String.fromCharCode(parseInt(hex,16));
  return /^[A-Za-z0-9._~-]$/.test(char)?char:'%'+hex.toUpperCase();
 });
 return normalize(actual)===normalize(expected);
}
module.exports={valid,note,noteBatch,id,settings,MAX_TITLE,MAX_HTML,sameLocalFileURL};
