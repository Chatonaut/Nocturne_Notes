'use strict';
// Bounded local-only OOXML text importer. No DTD/entity resolution or remote
// resource fetching; only safe HTTP(S)/mailto hyperlinks are retained. Images,
// macros and embedded objects are not imported.
const zlib=require('node:zlib');
const {safeLink,escapeText,MAX_HTML}=require('./content-policy');
const {sanitizeHTML}=require('./html-content');
const MAX_ZIP=20*1024*1024,MAX_UNPACKED=60*1024*1024,MAX_XML=8*1024*1024,WORD_NS='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MAX_ENTRIES=4096,MAX_NODES=100000,MAX_DEPTH=128,MAX_ROWS=100,MAX_COLUMNS=10,MAX_CELLS=3000;
const localName=name=>String(name).slice(String(name).lastIndexOf(':')+1);
const CRC_TABLE=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=CRC_TABLE[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function zipName(bytes,utf8){
 if(utf8)return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(bytes.some(b=>b>127))throw Error('Unsupported ZIP filename encoding');
 return bytes.toString('ascii');
}
function readZip(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<22||buffer.length>MAX_ZIP)throw Error('Invalid Word archive size');
 const lower=Math.max(0,buffer.length-22-65535);let end=-1;
 for(let i=buffer.length-22;i>=lower;i--)if(buffer.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0||end+22>buffer.length)throw Error('Invalid Word archive');
 const disk=buffer.readUInt16LE(end+4),cdDisk=buffer.readUInt16LE(end+6),diskCount=buffer.readUInt16LE(end+8),count=buffer.readUInt16LE(end+10);
 const cdSize=buffer.readUInt32LE(end+12),cdOffset=buffer.readUInt32LE(end+16),comment=buffer.readUInt16LE(end+20);
 if(disk||cdDisk||diskCount!==count||count<1||count>MAX_ENTRIES||cdSize===0xffffffff||cdOffset===0xffffffff||end+22+comment!==buffer.length||cdOffset+cdSize>end)throw Error('Unsupported Word archive layout');
 const entries=new Map();let offset=cdOffset,total=0;
 for(let i=0;i<count;i++){
  if(offset+46>cdOffset+cdSize||buffer.readUInt32LE(offset)!==0x02014b50)throw Error('Invalid Word archive directory');
  const madeBy=buffer.readUInt16LE(offset+4),flags=buffer.readUInt16LE(offset+8),method=buffer.readUInt16LE(offset+10);
  const crc=buffer.readUInt32LE(offset+16),compressed=buffer.readUInt32LE(offset+20),unpacked=buffer.readUInt32LE(offset+24);
  const nameLength=buffer.readUInt16LE(offset+28),extraLength=buffer.readUInt16LE(offset+30),commentLength=buffer.readUInt16LE(offset+32);
  const startDisk=buffer.readUInt16LE(offset+34),external=buffer.readUInt32LE(offset+38),localOffset=buffer.readUInt32LE(offset+42);
  const next=offset+46+nameLength+extraLength+commentLength;
  if(next>cdOffset+cdSize||startDisk!==0||flags&0x2041||(method!==0&&method!==8)||compressed===0xffffffff||unpacked===0xffffffff||localOffset===0xffffffff||localOffset>=cdOffset)throw Error('Unsupported Word archive entry');
  const name=zipName(buffer.subarray(offset+46,offset+46+nameLength),!!(flags&0x800));
  if(!name||name.includes('\\')||name.includes('\0')||name.startsWith('/')||name.split('/').some(part=>part==='..'||part==='.')||entries.has(name))throw Error('Unsafe Word archive path');
  const mode=(madeBy>>>8)===3?external>>>16:0;if((mode&0o170000)===0o120000)throw Error('Unsafe Word archive link');
  if(unpacked>MAX_UNPACKED||compressed>MAX_ZIP||unpacked>Math.max(1,compressed)*150)throw Error('Word archive expansion limit');
  total+=unpacked;if(total>MAX_UNPACKED)throw Error('Word archive expansion limit');
  entries.set(name,{name,flags,method,crc,compressed,unpacked,localOffset,nameBytes:buffer.subarray(offset+46,offset+46+nameLength)});
  offset=next;
 }
 if(offset!==cdOffset+cdSize)throw Error('Invalid Word archive directory length');
 const wanted=new Set(['[Content_Types].xml','word/document.xml','word/_rels/document.xml.rels','word/numbering.xml','word/styles.xml']);
 const result=new Map();
 for(const name of wanted){
  const entry=entries.get(name);if(!entry)continue;
  const p=entry.localOffset;
  if(p+30>cdOffset||buffer.readUInt32LE(p)!==0x04034b50)throw Error('Invalid Word archive entry header');
  const flags=buffer.readUInt16LE(p+6),method=buffer.readUInt16LE(p+8),nameLength=buffer.readUInt16LE(p+26),extraLength=buffer.readUInt16LE(p+28);
  if(flags!==entry.flags||method!==entry.method||nameLength!==entry.nameBytes.length||p+30+nameLength+extraLength>cdOffset||!buffer.subarray(p+30,p+30+nameLength).equals(entry.nameBytes))throw Error('Word archive entry mismatch');
  const dataStart=p+30+nameLength+extraLength,dataEnd=dataStart+entry.compressed;
  if(dataEnd>cdOffset)throw Error('Word archive entry bounds');
  const packed=buffer.subarray(dataStart,dataEnd);let plain;
  try{plain=entry.method===0?Buffer.from(packed):zlib.inflateRawSync(packed,{maxOutputLength:entry.unpacked+1});}catch{throw Error('Invalid compressed Word content');}
  if(plain.length!==entry.unpacked||crc32(plain)!==entry.crc)throw Error('Word archive checksum mismatch');
  if(plain.length>MAX_XML)throw Error('Word XML limit');
  result.set(name,new TextDecoder('utf-8',{fatal:true}).decode(plain));
 }
 if(!result.has('[Content_Types].xml')||!result.has('word/document.xml'))throw Error('Not a DOCX document');
 return result;
}
function decodeXml(value){
 if(/&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});)/.test(value))throw Error('Invalid Word XML entity');
 return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g,(all,entity)=>{
  const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};if(Object.hasOwn(named,entity))return named[entity];
  const point=entity[0]==='#'?(entity[1].toLowerCase()==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1))):0;
  if(!Number.isInteger(point)||point<1||point>0x10ffff||point>=0xd800&&point<=0xdfff||point<0x20&&![9,10,13].includes(point)||point>=0xfdd0&&point<=0xfdef||(point&0xffff)>=0xfffe)throw Error('Invalid Word XML character');
  return String.fromCodePoint(point);
 });
}
function tagEnd(xml,start){
 let quote='',i=start;
 for(;i<xml.length;i++){const c=xml[i];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')return i;}
 return -1;
}
function parseXml(xml){
 if(typeof xml!=='string'||xml.length>MAX_XML||/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml))throw Error('Unsafe Word XML');
 const root={name:'#root',attrs:Object.create(null),children:[]},stack=[root];let index=0,nodes=0;
 const addText=value=>{if(!value)return;const parent=stack[stack.length-1];parent.children.push({name:'#text',text:value,attrs:Object.create(null),children:[]});if(++nodes>MAX_NODES)throw Error('Word XML node limit');};
 while(index<xml.length){
  if(xml[index]!=='<'){const end=xml.indexOf('<',index),next=end<0?xml.length:end;addText(decodeXml(xml.slice(index,next)));index=next;continue;}
  if(xml.startsWith('<!--',index)){const end=xml.indexOf('-->',index+4);if(end<0)throw Error('Invalid Word XML comment');index=end+3;continue;}
  if(xml.startsWith('<![CDATA[',index)){const end=xml.indexOf(']]>',index+9);if(end<0)throw Error('Invalid Word XML CDATA');addText(xml.slice(index+9,end));index=end+3;continue;}
  if(xml.startsWith('<?',index)){const end=xml.indexOf('?>',index+2);if(end<0)throw Error('Invalid Word XML declaration');index=end+2;continue;}
  if(xml.startsWith('<!',index))throw Error('Unsupported Word XML declaration');
  const end=tagEnd(xml,index+1);if(end<0)throw Error('Invalid Word XML tag');
  let raw=xml.slice(index+1,end).trim();index=end+1;
  if(raw[0]==='/'){
   const name=raw.slice(1).trim();if(!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(name)||stack.length===1||stack[stack.length-1].qname!==name)throw Error('Mismatched Word XML tag');stack.pop();continue;
  }
  const selfClosing=/\/\s*$/.test(raw);if(selfClosing)raw=raw.replace(/\/\s*$/,'').trimEnd();
  const match=/^([A-Za-z_][A-Za-z0-9_.:-]*)/.exec(raw);if(!match)throw Error('Invalid Word XML element');
  const qname=match[1],attrs=Object.create(null);let cursor=match[0].length;
  while(cursor<raw.length){
   while(/\s/.test(raw[cursor]||''))cursor++;if(cursor>=raw.length)break;
   const am=/^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(raw.slice(cursor));if(!am)throw Error('Invalid Word XML attribute');
   const key=localName(am[0]);cursor+=am[0].length;while(/\s/.test(raw[cursor]||''))cursor++;
   if(raw[cursor++]!=='=')throw Error('Invalid Word XML attribute');while(/\s/.test(raw[cursor]||''))cursor++;
   const quote=raw[cursor++];if(quote!=='"'&&quote!=="'")throw Error('Invalid Word XML attribute');
   const close=raw.indexOf(quote,cursor);if(close<0)throw Error('Invalid Word XML attribute');
   if(Object.hasOwn(attrs,key))throw Error('Duplicate Word XML attribute');attrs[key]=decodeXml(raw.slice(cursor,close));cursor=close+1;
  }
  const node={name:localName(qname),qname,attrs,children:[]};stack[stack.length-1].children.push(node);
  if(++nodes>MAX_NODES)throw Error('Word XML node limit');
  if(!selfClosing){if(stack.length>=MAX_DEPTH)throw Error('Word XML depth limit');stack.push(node);}
 }
 const documentNodes=root.children.filter(node=>node.name!=='#text'||node.text.trim()!=='');
 if(stack.length!==1||documentNodes.length!==1||documentNodes[0].name==='#text')throw Error('Incomplete Word XML');
 return documentNodes[0];
}
const children=(node,name)=>node?.children?.filter(x=>x.name===name)||[];
const child=(node,name)=>children(node,name)[0]||null;
const attr=(node,name)=>node?.attrs?.[name]??'';
function textContent(node){
 let out='',stack=[node];while(stack.length){const n=stack.pop();if(n.name==='#text'){out+=n.text;continue;}for(let i=(n.children||[]).length-1;i>=0;i--)stack.push(n.children[i]);if(out.length>MAX_HTML)throw Error('Word text limit');}return out;
}
function isOn(node){const value=attr(node,'val').toLowerCase();return !['0','false','off','none'].includes(value);}
function relationships(xml){
 const result=new Map();if(!xml)return result;const root=parseXml(xml);if(root.name!=='Relationships')throw Error('Invalid Word relationships');
 for(const rel of children(root,'Relationship')){if(!String(attr(rel,'Type')).endsWith('/hyperlink')||attr(rel,'TargetMode')!=='External')continue;const url=safeLink(attr(rel,'Target'));if(url)result.set(attr(rel,'Id'),url);}
 return result;
}
function styleNames(xml){
 const result=new Map();if(!xml)return result;const root=parseXml(xml);if(root.name!=='styles')throw Error('Invalid Word styles');
 for(const style of children(root,'style')){const id=attr(style,'styleId'),name=attr(child(style,'name'),'val');if(id&&name)result.set(id,name);}
 return result;
}
function numbering(xml){
 const result=new Map();if(!xml)return result;const root=parseXml(xml);if(root.name!=='numbering')throw Error('Invalid Word numbering');const abstracts=new Map(),nums=new Map();
 for(const item of children(root,'abstractNum')){const levels=new Map();for(const lvl of children(item,'lvl'))levels.set(attr(lvl,'ilvl')||'0',attr(child(lvl,'numFmt'),'val')||'bullet');abstracts.set(attr(item,'abstractNumId'),levels);}
 for(const item of children(root,'num'))nums.set(attr(item,'numId'),attr(child(item,'abstractNumId'),'val'));
 for(const [id,abstractId] of nums)result.set(id,abstracts.get(abstractId)||new Map());
 return result;
}
function paragraphInfo(p,styleMap,numberMap){
 const props=child(p,'pPr'),styleId=attr(child(props,'pStyle'),'val'),styleName=styleMap.get(styleId)||styleId;
 const heading=/^heading\s*([1-6])$/i.exec(styleName||'');
 const num=child(props,'numPr'),numId=attr(child(num,'numId'),'val'),level=attr(child(num,'ilvl'),'val')||'0';
 if(!numId)return {heading:heading?Number(heading[1]):0,list:null};
 const format=numberMap.get(numId)?.get(level)||'bullet';
 return {heading:0,list:{id:numId,level,type:format==='bullet'?'ul':format==='none'?null:'ol'}};
}
function runHtml(run,rels,warnings){
 const props=child(run,'rPr');let value='';
 for(const node of run.children||[]){if(node.name==='rPr'||node.name==='lastRenderedPageBreak')continue;value+=inlineHtml(node,rels,warnings);}
 if(!value)return '';
 const bold=child(props,'b'),italic=child(props,'i'),underline=child(props,'u'),strike=child(props,'strike');
 if(bold&&isOn(bold))value='<strong>'+value+'</strong>';
 if(italic&&isOn(italic))value='<em>'+value+'</em>';
 if(underline&&attr(underline,'val')!=='none')value='<u>'+value+'</u>';
 if(strike&&isOn(strike))value='<s>'+value+'</s>';
 const color=attr(child(props,'color'),'val');if(/^[0-9a-f]{6}$/i.test(color)&&color.toLowerCase()!=='auto')value='<span style="color:#'+color+'">'+value+'</span>';
 const highlight=attr(child(props,'highlight'),'val').toLowerCase(),colors={yellow:'#ffff00',green:'#00ff00',cyan:'#00ffff',magenta:'#ff00ff',blue:'#0000ff',red:'#ff0000',darkblue:'#00008b',darkcyan:'#008b8b',darkgreen:'#006400',darkmagenta:'#8b008b',darkred:'#8b0000',darkyellow:'#808000',lightgray:'#d3d3d3',darkgray:'#a9a9a9',black:'#000000'};
 if(Object.hasOwn(colors,highlight))value='<span style="background-color:'+colors[highlight]+'">'+value+'</span>';
 return value;
}
function inlineHtml(node,rels,warnings){
 if(node.name==='#text')return escapeText(node.text);
 if(['drawing','pict','object','altChunk'].includes(node.name)){if(warnings)warnings.unsupported++;return '';}
 if(['del','delText','instrText'].includes(node.name))return '';
 if(node.name==='t')return (node.children||[]).map(x=>x.name==='#text'?escapeText(x.text):'').join('');
 if(node.name==='tab')return '&#9;';
 if(node.name==='br'||node.name==='cr')return '<br>';
 if(node.name==='noBreakHyphen')return '&#8209;';
 if(node.name==='softHyphen')return '&#173;';
 if(node.name==='r')return runHtml(node,rels,warnings);
 if(node.name==='hyperlink'){
  const body=(node.children||[]).map(x=>inlineHtml(x,rels,warnings)).join(''),url=rels.get(attr(node,'id'));return url&&body?'<a href="'+escapeText(url)+'">'+body+'</a>':body;
 }
 if(node.name==='fldSimple'||node.name==='smartTag'||node.name==='sdtContent'||node.name==='customXml'||node.name==='ins')return (node.children||[]).map(x=>inlineHtml(x,rels,warnings)).join('');
 if(['rPr','pPr','bookmarkStart','bookmarkEnd','proofErr','permStart','permEnd'].includes(node.name))return '';
 return (node.children||[]).map(x=>inlineHtml(x,rels,warnings)).join('');
}
function paragraphHtml(p,info,rels,warnings){
 const body=(p.children||[]).filter(n=>n.name!=='pPr').map(n=>inlineHtml(n,rels,warnings)).join('');
 if(info.heading)return '<h'+info.heading+'>'+body+'</h'+info.heading+'>';
 return '<p>'+(body||'<br>')+'</p>';
}
function tableHtml(table,rels,allowTables=true,styleMap=new Map(),numberMap=new Map(),warnings){
 const rows=children(table,'tr');if(!rows.length)return '';
 let logical=[],width=0;
 for(const row of rows){
  const cells=children(row,'tc'),expanded=[];
  for(const cell of cells){const span=Number(attr(child(child(cell,'tcPr'),'gridSpan'),'val')||1);if(!Number.isInteger(span)||span<1||span>MAX_COLUMNS)throw Error('Word table span limit');expanded.push(cell);for(let n=1;n<span;n++)expanded.push(null);}
  width=Math.max(width,expanded.length);logical.push(expanded);
 }
 if(rows.length>MAX_ROWS||width>MAX_COLUMNS||rows.length*width>MAX_CELLS)throw Error('Word table size limit');if(width<1)return '';
 if(!allowTables){
  return logical.map(row=>'<p>'+row.filter(Boolean).map(cell=>textContent(cell)).map(escapeText).join(' · ')+'</p>').join('');
 }
 const output=['<table><tbody>'];
 for(const row of logical){
  output.push('<tr>');
  for(let i=0;i<width;i++){
   const cell=row[i],props=child(cell,'tcPr'),merge=child(props,'vMerge');
   const content=cell&&attr(merge,'val')!=='continue'?blocksHtml((cell.children||[]).filter(n=>n.name!=='tcPr'),rels,false,styleMap,numberMap,warnings):'';
   output.push('<td>'+(content||'<p><br></p>')+'</td>');
  }
  output.push('</tr>');
 }
 output.push('</tbody></table>');return output.join('');
}
function blocksHtml(nodes,rels,allowTables=true,styleMap=new Map(),numberMap=new Map(),warnings){
 let html='',list=null;
 const close=()=>{if(list){html+='</'+list.type+'>';list=null;}};
 for(const node of nodes){
  if(node.name==='p'){
   const info=paragraphInfo(node,styleMap,numberMap);
   if(info.list?.type){
    const key=info.list.id+':'+info.list.level+':'+info.list.type;
    if(list&&list.key!==key)close();
    if(!list){list={key,type:info.list.type};html+='<'+list.type+'>';}
    const body=(node.children||[]).filter(n=>n.name!=='pPr').map(n=>inlineHtml(n,rels,warnings)).join('');
    html+='<li>'+(body||'<br>')+'</li>';
   }else{close();html+=paragraphHtml(node,info,rels,warnings);}
  }else if(node.name==='tbl'){close();html+=tableHtml(node,rels,allowTables,styleMap,numberMap,warnings);}
  else if(node.name==='sdt'||node.name==='sdtContent'||node.name==='customXml'){close();html+=blocksHtml(node.children||[],rels,allowTables,styleMap,numberMap,warnings);}
 }
 close();return html;
}
function parseDocx(buffer){
 const files=readZip(buffer),types=parseXml(files.get('[Content_Types].xml')),document=parseXml(files.get('word/document.xml'));
 if(types.name!=='Types'||document.name!=='document'||!Object.values(document.attrs).includes(WORD_NS))throw Error('Unsupported Word document namespace');
 const body=child(document,'body');if(!body)throw Error('Word document body missing');
 const rels=relationships(files.get('word/_rels/document.xml.rels')),styles=styleNames(files.get('word/styles.xml')),numbers=numbering(files.get('word/numbering.xml'));
 const warnings={unsupported:0},html=blocksHtml(body.children||[],rels,true,styles,numbers,warnings);
 if(html.length>MAX_HTML)throw Error('HTML limit');
 return {html:sanitizeHTML(html||'<p></p>'),warnings:warnings.unsupported};
}
module.exports={parseDocx,readZip,parseXml,MAX_DOCX_FILE:MAX_ZIP};
