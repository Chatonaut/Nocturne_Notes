'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {parseDocx}=require('../docx-import');
const {listTxt,importTxt}=require('../v3-services');
const {contentTypes,docx,documentXml,relationships,zip}=require('./docx-fixtures');
test('DOCX import preserves supported Word text, headings, lists, tables and safe hyperlinks',()=>{
 const parsed=parseDocx(docx()),html=parsed.html;assert.equal(parsed.warnings,0);
 assert.match(html,/<h1>Заголовок<\/h1>/);
 assert.match(html,/<u><em><strong>Жирный курсив с подчёркиванием<\/strong><\/em><\/u>/);
 assert.match(html,/<ul><li>Пункт списка<\/li><\/ul>/);
 assert.match(html,/<a href="https:\/\/example\.com\/"/);
 assert.match(html,/<table><tbody><tr><td><p>Ячейка A<\/p><\/td><td><p>Ячейка B<\/p><\/td><\/tr><tr><td><p>Ячейка C<\/p><\/td><td>/);
 assert.doesNotMatch(html,/<script|<iframe|colspan|rowspan/i);
});
test('DOCX import strips unsafe hyperlinks and ignores external/embedded active content',()=>{
 const rels=relationships.replace('https://example.com/','javascript:alert(1)');
 const xml=documentXml('<w:p><w:r><w:drawing><w:object><w:t>НЕ ИМПОРТИРОВАТЬ</w:t></w:object></w:drawing></w:r></w:p>');
 const parsed=parseDocx(docx(xml,rels)),html=parsed.html;assert.equal(parsed.warnings,1,'Unsupported embedded content must be reported');
 assert.doesNotMatch(html,/<a href=/);
 assert.doesNotMatch(html,/НЕ ИМПОРТИРОВАТЬ/);
 assert.match(html,/Ссылка/);
});
test('DOCX import rejects DTD, malformed XML, unsafe ZIP paths, and corrupt checksums',()=>{
 const dtd='<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+documentXml();
 assert.throws(()=>parseDocx(docx(dtd)),/Unsafe Word XML/);
 assert.throws(()=>parseDocx(docx('<w:document><w:body></w:document>')),/Mismatched|Incomplete/);
 assert.throws(()=>parseDocx(zip([['../outside.txt','x'],['[Content_Types].xml',contentTypes],['word/document.xml',documentXml()]])),/Unsafe Word archive path/);
 const broken=docx();const signature=Buffer.from([0x50,0x4b,0x01,0x02]);const central=broken.indexOf(signature);assert.ok(central>0);broken.writeUInt32LE((broken.readUInt32LE(central+16)^1)>>>0,central+16);
 assert.throws(()=>parseDocx(broken),/checksum mismatch/);
});
test('DOCX import rejects compressed expansion bombs and unsupported packages',()=>{
 const bomb='<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>'+('A'.repeat(500000))+'</w:t></w:r></w:p></w:body></w:document>';
 assert.throws(()=>parseDocx(docx(bomb)),/expansion limit/);
 assert.throws(()=>parseDocx(zip([['word/document.xml',documentXml()]])),/Not a DOCX/);
});
test('mass import accepts TXT and DOCX together and ignores DOCM',async()=>{
 // The system can advertise TEMP through an alias; model the canonical paths
 // delivered by the file picker while keeping rejection of redirected paths.
 const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'nocturne-word-import-'));
 try{
  const txt=path.join(root,'Обычная заметка.txt'),word=path.join(root,'Документ Word.docx'),macro=path.join(root,'Макросы.docm');
  fs.writeFileSync(txt,'Первая строка\nВторая строка');fs.writeFileSync(word,docx());fs.writeFileSync(macro,'not imported');
  const plan=listTxt([txt,word,macro],'files',null);
  assert.equal(plan.files.length,2);assert.equal(plan.skipped,1);assert.deepEqual(plan.files.map(x=>x.format),['txt','docx']);
  const batches=[],store={importTxtBatch(entries){batches.push(...entries);return entries.length;}};
  const result=await importTxt(store,plan,{choice:'auto',stopped:()=>false,progress:()=>{}});
  assert.deepEqual(result,{imported:2,failed:0,skipped:1,cancelled:false,error:null,unsupported:0});
  assert.equal(batches.length,2);assert.equal(batches[0].title,'Обычная заметка');assert.match(batches[0].html,/<p>Первая строка<\/p>/);
  assert.equal(batches[1].title,'Документ Word');assert.match(batches[1].html,/<h1>Заголовок<\/h1>/);
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('mass import rejects a same-size replacement made after confirmation',async()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'nocturne-import-identity-'));
 try{
  const file=path.join(root,'note.txt'),replacement=path.join(root,'replacement.txt');
  fs.writeFileSync(file,'first');fs.writeFileSync(replacement,'other');
  const plan=listTxt([file],'files',null);
  assert.equal(plan.files.length,1);
  fs.renameSync(replacement,file);
  const result=await importTxt({importTxtBatch(){assert.fail('Changed file was imported');}},plan,{choice:'auto',stopped:()=>false,progress:()=>{}});
  assert.equal(result.imported,0);assert.equal(result.failed,1);
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('DOCX parser is included in the desktop package and native picker filter',()=>{
 const pkg=require('../package.json'),main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
 assert.ok(pkg.build.files.includes('docx-import.js'),'Portable/Setup package must include the DOCX parser');
 assert.ok(main.includes("extensions:['txt','docx']"),'Native file picker must accept DOCX');
});

test('DOCX parser enforces WordprocessingML namespace and XML entity case',()=>{
 const xml=documentXml();
 assert.throws(()=>parseDocx(docx(xml.replace('http://schemas.openxmlformats.org/wordprocessingml/2006/main','urn:untrusted'))),/Unsupported Word document namespace/);
 assert.throws(()=>parseDocx(docx(xml.replace('Заголовок','&AMP;'))),/Invalid Word XML entity/);
});
