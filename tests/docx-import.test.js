'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const {parseDocx}=require('../docx-import');
const {listTxt,importTxt}=require('../v3-services');
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(entries){
 const locals=[],centrals=[];let offset=0;
 for(const [name,value] of entries){
  const filename=Buffer.from(name,'utf8'),plain=Buffer.from(value,'utf8'),packed=zlib.deflateRawSync(plain),crc=crc32(plain);
  const local=Buffer.alloc(30+filename.length);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(8,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(plain.length,22);local.writeUInt16LE(filename.length,26);filename.copy(local,30);
  locals.push(local,packed);
  const central=Buffer.alloc(46+filename.length);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(0x0314,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(8,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(plain.length,24);central.writeUInt16LE(filename.length,28);central.writeUInt32LE(offset,42);filename.copy(central,46);centrals.push(central);
  offset+=local.length+packed.length;
 }
 const cd=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,cd,end]);
}
const contentTypes='<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const relationships='<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/></Relationships>';
const styles='<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>';
const numbering='<?xml version="1.0"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
function documentXml(extra=''){
 return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+
 '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Заголовок</w:t></w:r></w:p>'+
 '<w:p><w:r><w:rPr><w:b/><w:i/><w:u w:val="single"/></w:rPr><w:t>Жирный курсив с подчёркиванием</w:t></w:r><w:hyperlink r:id="rId1"><w:r><w:t>Ссылка</w:t></w:r></w:hyperlink></w:p>'+
 '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Пункт списка</w:t></w:r></w:p>'+
 '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ячейка A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Ячейка B</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Ячейка C</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'+
 extra+'<w:sectPr/></w:body></w:document>';
}
function docx(xml=documentXml(),rels=relationships){
 return zip([['[Content_Types].xml',contentTypes],['word/document.xml',xml],['word/_rels/document.xml.rels',rels],['word/styles.xml',styles],['word/numbering.xml',numbering]]);
}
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
