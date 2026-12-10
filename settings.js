'use strict';
(function(root){
const EDITOR_FONTS=Object.freeze({
 segoe:Object.freeze({label:'Segoe UI Variable',family:'"Segoe UI Variable Text","Segoe UI",Inter,Arial,sans-serif'}),
 arial:Object.freeze({label:'Arial',family:'Arial,"Segoe UI",sans-serif'}),
 calibri:Object.freeze({label:'Calibri',family:'Calibri,"Segoe UI",sans-serif'}),
 verdana:Object.freeze({label:'Verdana',family:'Verdana,"Segoe UI",sans-serif'}),
 tahoma:Object.freeze({label:'Tahoma',family:'Tahoma,"Segoe UI",sans-serif'}),
 georgia:Object.freeze({label:'Georgia',family:'Georgia,"Times New Roman",serif'}),
 times:Object.freeze({label:'Times New Roman',family:'"Times New Roman",Georgia,serif'})
});
const BACKUP_INTERVALS=Object.freeze([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,36,48,72,96,120,144,168]);
const DEFAULT_SETTINGS=Object.freeze({language:'en',minimizeToTray:false,editorFont:'segoe',fontSize:17,titleSize:20,lineHeight:1.1,autosaveMs:60000,restoreLastProject:true,sidebarWidth:240,formatToolbarEnabled:true,saveIndicatorsEnabled:true,spellcheckEnabled:false,theme:'dark',wordCount:false,autoLink:true,idleLock:false,idleMinutes:5,lockScreen:false,showShortcut:false,showAccelerator:'Ctrl+Alt+N',captureShortcut:false,captureAccelerator:'Ctrl+Alt+Shift+N',backupEnabled:false,backupHours:24,backupRetention:7,backupChangedOnly:true,updateMode:'off',showNoteTitle:true,showFolderCounts:false,attachmentButton:true});
function safeSettings(raw){
 const v=raw&&typeof raw==='object'?raw:{};
 return {
  language:v.language==='ru'?'ru':'en',
  minimizeToTray:v.minimizeToTray===true,
  editorFont:typeof v.editorFont==='string'&&Object.hasOwn(EDITOR_FONTS,v.editorFont)?v.editorFont:DEFAULT_SETTINGS.editorFont,
  fontSize:Number.isInteger(v.fontSize)&&v.fontSize>=10&&v.fontSize<=35?v.fontSize:17,
  titleSize:Number.isInteger(v.titleSize)&&v.titleSize>=15&&v.titleSize<=35?v.titleSize:20,
  lineHeight:Number.isFinite(v.lineHeight)&&v.lineHeight>=1&&v.lineHeight<=2?Math.round(v.lineHeight*10)/10:1.1,
  autosaveMs:Number.isInteger(v.autosaveMs)&&v.autosaveMs>=60000&&v.autosaveMs<=1200000&&v.autosaveMs%60000===0?v.autosaveMs:60000,
  restoreLastProject:typeof v.restoreLastProject==='boolean'?v.restoreLastProject:true,
  sidebarWidth:Number.isFinite(v.sidebarWidth)?Math.max(120,Math.min(10000,Math.round(v.sidebarWidth))):240,
  formatToolbarEnabled:typeof v.formatToolbarEnabled==='boolean'?v.formatToolbarEnabled:true,
  saveIndicatorsEnabled:typeof v.saveIndicatorsEnabled==='boolean'?v.saveIndicatorsEnabled:true,
  spellcheckEnabled:typeof v.spellcheckEnabled==='boolean'?v.spellcheckEnabled:false,
  showNoteTitle:typeof v.showNoteTitle==='boolean'?v.showNoteTitle:true,
  attachmentButton:v.attachmentButton!==false,
  showFolderCounts:v.showFolderCounts===true,
  theme:v.theme==='light'?'light':'dark',wordCount:v.wordCount===true,autoLink:v.autoLink!==false,
  idleLock:v.idleLock===true,idleMinutes:Number.isInteger(v.idleMinutes)&&v.idleMinutes>=1&&v.idleMinutes<=60?v.idleMinutes:5,lockScreen:v.lockScreen===true,
  showShortcut:v.showShortcut===true,showAccelerator:typeof v.showAccelerator==='string'&&/^(?:(?:Ctrl|Alt|Shift)\+){1,3}[A-Z0-9]$/i.test(v.showAccelerator)?v.showAccelerator:'Ctrl+Alt+N',
  captureShortcut:v.captureShortcut===true,captureAccelerator:typeof v.captureAccelerator==='string'&&/^(?:(?:Ctrl|Alt|Shift)\+){1,3}[A-Z0-9]$/i.test(v.captureAccelerator)?v.captureAccelerator:'Ctrl+Alt+Shift+N',
  backupEnabled:v.backupEnabled===true,backupHours:BACKUP_INTERVALS.includes(v.backupHours)?v.backupHours:24,backupRetention:Number.isInteger(v.backupRetention)&&v.backupRetention>=1&&v.backupRetention<=30?v.backupRetention:7,backupChangedOnly:v.backupChangedOnly!==false,updateMode:['launch','daily'].includes(v.updateMode)?v.updateMode:'off'
 };
}
 const api={DEFAULT_SETTINGS,EDITOR_FONTS,BACKUP_INTERVALS,safeSettings};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.NocturneSettings=api;
})(typeof window==='object'?window:globalThis);
