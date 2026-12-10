'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {EN,text,errorText,locale}=require('../i18n');
test('localization catalog covers native tooltips, static labels, and known storage errors',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 for(const match of html.matchAll(/(?:title|aria-label|placeholder|data-placeholder|alt)="([^"]*[А-Яа-яЁё][^"]*)"/g))assert.ok(Object.hasOwn(EN,match[1]),'Missing static attribute: '+match[1]);
 for(const match of html.matchAll(/>([^<>]*[А-Яа-яЁё][^<>]*)</g)){
  const key=match[1].trim();if(key.startsWith('— '))continue;
  assert.ok(Object.hasOwn(EN,key),'Missing static label: '+key);
 }
 for(const file of ['reference/legacy-storage.js','storage-v3.js','recovery.js','main.js','project-files.js','project-maintenance.js']){
  const js=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  for(const m of js.matchAll(/new Error\('([^']*[А-Яа-яЁё][^']*)'(?=[,)])/g)){
   const key=m[1].replaceAll('ё','е').replace('Логическая проверка recovery не пройдена','Проверка данных восстановления не пройдена');
   assert.ok(Object.hasOwn(EN,key),'Missing error: '+m[1]);
  }
 }
 assert.equal(text('en','Поиск и замена'),'Find and Replace');
 assert.equal(text('ru','Поиск и замена'),'Поиск и замена');
 assert.equal(errorText('en',"Error invoking remote method 'delete-note': Error: Нельзя удалить последнюю заметку"),'Cannot delete the last note');
 assert.equal(errorText('en',"Error invoking remote method 'delete-note': Error: Cannot delete the last note"),'Cannot delete the last note');
 assert.equal(locale('ru'),'ru-RU');assert.equal(locale('en'),'en-US');
});
test('dynamic, nested IPC and system errors are localized without leaking exception data',()=>{
 const shortcut="Error invoking remote method 'update-settings': Error: Не удалось зарегистрировать горячую клавишу: Ctrl+Alt+X";
 assert.equal(errorText('en',shortcut),'Could not register shortcut: Ctrl+Alt+X');
 assert.equal(errorText('ru',"Error invoking remote method 'outer': Error: "+shortcut),'Не удалось зарегистрировать горячую клавишу: Ctrl+Alt+X');
 assert.equal(errorText('en','Название папки должно содержать от 1 до 50 символов'),'The folder name must contain 1 to 50 characters');
 assert.equal(errorText('ru','The tag name must contain 1 to 20 characters'),'Название тега должно содержать от 1 до 20 символов');
 for(const language of ['en','ru']){
  const detail='SYNTHETIC_PASSWORD_OR_NOTE';
  assert.equal(errorText(language,new Error(detail)),text(language,'Не удалось выполнить действие'));
  assert.equal(errorText(language,Object.assign(new Error(detail),{code:'ENOSPC'})),text(language,'Нет места для сохранения файла'));
 }
});

test('tray menu and settings are bilingual',()=>{assert.equal(text('en','Приложение'),'Application');assert.equal(text('en','Сворачивать в трей при закрытии'),'Minimize to tray on close');assert.equal(text('en','Открыть Nocturne Notes'),'Open Nocturne Notes');assert.equal(text('en','Выход'),'Exit');assert.equal(text('ru','Выход'),'Выход');});

test('direct application-owned Russian strings are bilingual and use е instead of ё',()=>{
 for(const file of ['renderer.js','main.js','drafts.js','html-content.js','recovery.js','preview-api.js']){
  const js=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  for(const m of js.matchAll(/(?:\bt\(|\btoast\(|new Error\(|\btitle:|\bconfirm:)\s*(['"])([^'"\n]*[А-Яа-яЁё][^'"\n]*)\1/g)){
   assert.ok(Object.hasOwn(EN,m[2]),file+' missing translation: '+m[2]);assert.ok(!/[Ёё]/.test(m[2]),file+' inconsistent Russian spelling: '+m[2]);
  }
 }
 for(const key of Object.keys(EN))assert.ok(!/[Ёё]/.test(key),'Inconsistent Russian spelling: '+key);
});

test('dynamic menus, compact search scopes and settings stay localized after runtime language changes',()=>{
 const renderer=fs.readFileSync(path.join(__dirname,'../renderer.js'),'utf8');
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const pairs=new Map();
 for(const match of renderer.matchAll(/\bL\('([^']+)','([^']+)'\)/g)){
  const ru=match[1],en=match[2];assert.ok(ru.trim()&&en.trim(),'Empty L() translation pair');
  if(pairs.has(ru))assert.equal(pairs.get(ru),en,'Conflicting translation pair for '+ru);else pairs.set(ru,en);
  assert.ok(!/[\r\n]/.test(ru),'Unexpected line break in Russian label: '+ru);
 }
 assert.ok(renderer.includes("document.querySelectorAll('[data-i18n-ru][data-i18n-en]')"));
 assert.ok(renderer.includes("document.querySelectorAll('[data-i18n-title-ru][data-i18n-title-en]')"));
 assert.ok(renderer.includes("item.dataset.i18nRu=ru;item.dataset.i18nEn=en"));
 assert.match(html,/>Проект<\/button>/);
 assert.match(html,/>Фильтр<\/button>/);
 assert.match(html,/<span>Экспорт<\/span>/);
 assert.equal(text('en','Фильтр'),'Filter');
 assert.equal(text('en','Экспорт'),'Export');
 assert.equal(text('en','Импорт'),'Import');
 const editor=renderer.slice(renderer.indexOf('data-v3-tab="editor"'),renderer.indexOf('data-v3-tab="saving"'));
 assert.ok(editor.indexOf("setting-show-title")>editor.indexOf("setting-spellcheck"),'Note title setting must follow spell check');
 assert.ok(editor.indexOf("setting-attachments")>editor.indexOf("setting-show-title"),'Attachment button setting must be last');
 const saving=renderer.slice(renderer.indexOf('data-v3-tab="saving"'),renderer.indexOf('data-v3-tab="security"'));
 const delaySlot=saving.indexOf('${delay}'),restoreSlot=saving.indexOf("setting-restore"),backupSlot=saving.indexOf("setting-backup-dir");
 assert.ok(backupSlot>=0&&delaySlot>backupSlot,'Autosave must follow backup controls');
 assert.ok(restoreSlot>delaySlot&&!saving.slice(delaySlot,restoreSlot).includes('v3-section-divider'),'Restore must immediately follow autosave without a divider');
 assert.match(renderer,/const delay=range\('setting-autosave'/);
 const security=renderer.slice(renderer.indexOf('data-v3-tab="security"'),renderer.indexOf('data-v3-tab="application"'));
 assert.ok(security.indexOf("setting-lock-screen")<security.indexOf("setting-idle-minutes"),'Win+L must be above the idle slider');
});
