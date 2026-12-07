'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {markdown,sanitizeHTML}=require('../html-content');
const {updateResult,readPreferences,exportBaseName}=require('../v3-services');
test('corrupt preferences are preserved byte for byte before returning defaults',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-prefs-test-'));
 try{
  const file=path.join(dir,'preferences.json');
  assert.deepEqual(readPreferences(file),{});
  const valid={settings:{theme:'light'},recent:['synthetic.ns']};
  fs.writeFileSync(file,JSON.stringify(valid));
  assert.deepEqual(readPreferences(file),valid);
  assert.deepEqual(fs.readdirSync(dir),['preferences.json']);
  for(const invalid of ['{"recent":','[1, 2]']){
   fs.writeFileSync(file,invalid);
   assert.deepEqual(readPreferences(file),{});
   assert.equal(fs.readFileSync(file,'utf8'),invalid);
  }
  const copies=fs.readdirSync(dir).filter(name=>name.endsWith('.bak')).map(name=>fs.readFileSync(path.join(dir,name),'utf8')).sort();
  assert.deepEqual(copies,['[1, 2]','{"recent":']);
  const invalidUtf8=Buffer.concat([Buffer.from('{"theme":"'),Buffer.from([0xff]),Buffer.from('"}')]);
  fs.writeFileSync(file,invalidUtf8);
  assert.deepEqual(readPreferences(file),{});
  assert.ok(fs.readdirSync(dir).filter(name=>name.endsWith('.bak')).some(name=>fs.readFileSync(path.join(dir,name)).equals(invalidUtf8)));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('export suggestions avoid device names and preserve complete Unicode graphemes',()=>{
 for(const name of ['CON','NUL.txt','COM1 ', 'LPT²', 'CONOUT$'])assert.ok(exportBaseName(name,'Project').startsWith('_'));
 assert.equal(exportBaseName('a:b.  ','Project'),'a_b');
 assert.equal(exportBaseName(' . ','Project'),'Project');
 assert.equal(exportBaseName('x'.repeat(64)+'😀','Project'),'x'.repeat(64));
 assert.equal(exportBaseName('x'.repeat(64)+'и\u0306','Project'),'x'.repeat(64));
 assert.equal(exportBaseName('Привет 😀','Project'),'Привет 😀');
});
const release=(name,tag='v3.0.0')=>({draft:false,prerelease:false,tag_name:tag,assets:[{name,size:104984817}],body:'Release'});
test('official release assets accept exact space and dot names',()=>{
 for(const name of ['Nocturne Notes Portable.exe','Nocturne.Notes.Portable.exe'])assert.equal(updateResult(release(name),'3.0.0',true).available,false);
 assert.equal(updateResult(release('Nocturne.Notes.Setup.exe','v3.0.1'),'3.0.0',false).available,true);
 assert.throws(()=>updateResult(release('other.exe'),'3.0.0',true),/missing/);
 assert.throws(()=>updateResult({...release('Nocturne.Notes.Portable.exe'),prerelease:true},'3.0.0',true));
});
test('Markdown preserves plain table structure without inventing header cells',()=>{
 const input='<table><tbody><tr><td>A &amp; B</td><td><strong>C</strong></td></tr><tr><td>Second</td><td>D</td></tr></tbody></table>';
 const md=markdown(input);assert.equal(md,sanitizeHTML(input));assert.doesNotMatch(md,/<th>|\| ---/);
 assert.equal(sanitizeHTML(md),sanitizeHTML(input));
});


test('Markdown preserves nested lists and exports 3000 levels without recursive stack growth',()=>{
 const nested='<ul><li>Parent<ul><li>Child</li></ul></li><li>Second</li></ul>';
 assert.equal(markdown(nested),'- Parent\n    - Child\n- Second');
 const depth=3000,input='<span>'.repeat(depth)+'deep'+'</span>'.repeat(depth);
 assert.equal(markdown(input),'deep');
 const levels=1500,list='<ul><li>x'.repeat(levels)+'</li></ul>'.repeat(levels);
 const rendered=markdown(list);
 assert.ok(rendered.startsWith('- x'));
 assert.ok(rendered.length>4_000_000);
 assert.ok(rendered.length<20_000_000);
});

const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {backupProject}=require('../v3-services');
const {newProjectV3,ProjectStoreV3}=require('../storage-v3');
test('localized Inbox is durable, reused across languages, and unfinished capture blocks backup',()=>{
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v3-correction-')));let store,copy;
 try{
  const file=path.join(dir,'project.ns');newProjectV3(file);store=new ProjectStoreV3(file);
  const active=store.activeId(),draft={requestId:'123e4567-e89b-12d3-a456-426614174001',revision:1,title:'One',body:'Text'};
  store.saveCaptureDraft(draft);assert.throws(()=>backupProject(store,dir),/Quick Capture/);
  const first=store.commitCapture(draft,'Входящие');
  const second=store.commitCapture({...draft,requestId:'123e4567-e89b-12d3-a456-426614174002'},'Inbox');
  const state=store.snapshot();assert.equal(state.folders.length,1);assert.equal(state.folders[0].name,'Входящие');assert.equal(state.activeId,active);
  assert.equal(state.notes.find(n=>n.id===first).folderId,state.notes.find(n=>n.id===second).folderId);
  const entry=backupProject(store,dir);copy=new ProjectStoreV3(entry.file);assert.equal(copy.activeId(),active);assert.deepEqual(copy.snapshot().folders,state.folders);
 }finally{copy?.close();store?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('ambiguous Inbox preserves capture draft and does not write a note',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nocturne-v3-inbox-'));let store;
 try{
  const file=path.join(dir,'project.ns');newProjectV3(file);store=new ProjectStoreV3(file);store.createFolder('Inbox');store.createFolder('Входящие');
  const draft={requestId:'123e4567-e89b-12d3-a456-426614174003',revision:1,title:'One',body:'Text'};
  assert.throws(()=>store.commitCapture(draft,'Inbox'),/Multiple Inbox/);assert.equal(store.captureDraft().body,'Text');assert.equal(store.snapshot().notes.length,1);
 }finally{store?.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('offline automatic links recognize bare and international domains but reject unsafe schemes',()=>{
 const {autoLinkCandidate}=require('../content-policy');
 for(const host of ['site.com','www.site.ru','sub.example.co.uk','пример.рф','site.com:443/a?b=1','https://site.com','http://example.org','user@site.ru'])assert.ok(autoLinkCandidate(host),host);
 for(const value of ['javascript:alert(1)','file:///C:/test','ftp://site.com','not a domain','one','1.2.3.4','bad-.ru','https:\\site.com','a@b','user@site.com@evil.com','site.com<script>'])assert.equal(autoLinkCandidate(value),'',value);
 assert.equal(autoLinkCandidate('example.co.uk'),'https://example.co.uk/');
 assert.equal(autoLinkCandidate('user@site.ru'),'mailto:user@site.ru');
});

test('TXT encoding detects UTF-8, BOM UTF-16 and Cyrillic CP1251 without accepting control bytes',()=>{
 const {decodeTxt}=require('../v3-services');
 assert.equal(decodeTxt(Buffer.from('Привет')),'Привет');
 assert.equal(decodeTxt(Buffer.concat([Buffer.from([255,254]),Buffer.from('Привет','utf16le')])),'Привет');
 assert.equal(decodeTxt(Buffer.from([0xcf,0xf0,0xe8,0xe2,0xe5,0xf2])),'Привет');
 assert.throws(()=>decodeTxt(Buffer.from([0x00,0x04,0xff])));
 assert.throws(()=>decodeTxt(Buffer.from([0xef,0xbb,0xbf,0xff])));
});


test('automatic link identity survives canonical storage without relaxing URL policy',()=>{
 const automatic='<p><a href="https://example.co.uk/" data-auto-link="1">example.co.uk</a></p>';
 const clean=sanitizeHTML(automatic);
 assert.match(clean,/data-auto-link="1"/);
 assert.equal(sanitizeHTML(clean),clean);
 const unsafe=sanitizeHTML('<p><a href="javascript:alert(1)" data-auto-link="1">text</a></p>');
 assert.doesNotMatch(unsafe,/href=|data-auto-link/);
 assert.match(unsafe,/text/);
});
