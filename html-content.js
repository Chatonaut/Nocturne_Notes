'use strict';
const {parseFragment}=require('parse5');
const {serialize,escapeText,safeLink,MAX_HTML,MAX_DEPTH}=require('./content-policy');
const sanitizeHTML=html=>{const raw=String(html||'');if(raw.length>MAX_HTML)throw Error('HTML limit');return serialize(parseFragment(raw));};
const escapeMarkdown=s=>String(s).replace(/[\\*_{}\[\]<>#~|]/g,'\\$&').replaceAll(String.fromCharCode(96),'\\'+String.fromCharCode(96));
const MAX_MARKDOWN_OUTPUT=20_000_000;
function markdown(html){
 const root=parseFragment(sanitizeHTML(html));
 // An explicit task stack avoids consuming the JavaScript call stack on deep,
 // otherwise valid documents. Both traversal depth and output size stay bounded.
 const buffers=[{parts:[],length:0}];
 let bufferedLength=0;
 const append=value=>{
  if(!value)return;
  const text=String(value),target=buffers[buffers.length-1];
  target.parts.push(text);target.length+=text.length;bufferedLength+=text.length;
  if(target.length>MAX_MARKDOWN_OUTPUT||bufferedLength>MAX_MARKDOWN_OUTPUT*2)throw new Error('Заметка слишком большая');
 };
 const begin=()=>buffers.push({parts:[],length:0});
 const end=transform=>{
  const child=buffers.pop();
  if(!child||!buffers.length)throw new Error('Invalid Markdown conversion state');
  const value=transform(child.parts.join(''));
  bufferedLength-=child.length;
  append(value);
 };
 const tasks=[{type:'nodes',nodes:root.childNodes,depth:0,nesting:0}];
 while(tasks.length){
  const task=tasks.pop();
  if(task.type==='raw'){append(task.value);continue;}
  if(task.type==='begin'){begin();continue;}
  if(task.type==='end'){end(task.transform);continue;}
  if(task.type==='nodes'){
   for(let i=task.nodes.length-1;i>=0;i--)tasks.push({type:'node',node:task.nodes[i],depth:task.depth,nesting:task.nesting});
   continue;
  }
  const n=task.node,depth=task.depth,nesting=task.nesting;
  if(nesting>MAX_DEPTH)throw new Error('Заметка слишком большая');
  if(n.nodeName==='#text'){append(escapeMarkdown(n.value));continue;}
  const tag=n.tagName,children=n.childNodes||[];
  if(tag==='table'){append('\n\n'+serialize({childNodes:[n]})+'\n\n');continue;}
  if(tag==='ul'||tag==='ol'){
   const items=children.filter(c=>c.tagName==='li');
   const checklist=tag==='ul'&&n.attrs?.some(a=>a.name==='data-checklist'&&a.value==='1');
   tasks.push({type:'raw',value:'\n'});
   for(let i=items.length-1;i>=0;i--){
    const li=items[i],nested=(li.childNodes||[]).filter(c=>c.tagName==='ul'||c.tagName==='ol');
    const body=(li.childNodes||[]).filter(c=>!nested.includes(c));
    const checked=li.attrs?.some(a=>a.name==='data-checked'&&a.value==='1');
    const prefix=checklist?(checked?'- [x] ':'- [ ] '):tag==='ol'?(i+1)+'. ':'- ';
    const indent=' '.repeat(depth*4);
    for(let j=nested.length-1;j>=0;j--){
     tasks.push({type:'end',transform:v=>v.replace(/\n$/,'')});
     tasks.push({type:'node',node:nested[j],depth:depth+1,nesting:nesting+1});
     tasks.push({type:'begin'});
    }
    tasks.push({type:'end',transform:v=>indent+prefix+v.trim().replace(/\n/g,'\n'+indent+' '.repeat(prefix.length))});
    tasks.push({type:'nodes',nodes:body,depth:depth+1,nesting:nesting+1});
    tasks.push({type:'begin'});
    if(i>0)tasks.push({type:'raw',value:'\n'});
   }
   tasks.push({type:'raw',value:'\n'});
   continue;
  }
  if(/^h[1-6]$/.test(tag||'')){
   tasks.push({type:'end',transform:v=>'\n'+'#'.repeat(Number(tag[1]))+' '+v.trim()+'\n\n'});
   tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
   tasks.push({type:'begin'});
   continue;
  }
  if(tag==='strong'||tag==='em'||tag==='s'){
   const marker=tag==='strong'?'**':tag==='em'?'_':'~~';
   tasks.push({type:'end',transform:v=>v?marker+v+marker:''});
   tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
   tasks.push({type:'begin'});
   continue;
  }
  if(tag==='a'){
   const url=safeLink(n.attrs?.find(a=>a.name==='href')?.value);
   if(url){
    tasks.push({type:'raw',value:'](<'+url.replace(/</g,'%3C').replace(/>/g,'%3E').replace(/\\/g,'%5C')+'>)'});
    tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
    tasks.push({type:'raw',value:'['});
   }else tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
   continue;
  }
  if(tag==='blockquote'){
   tasks.push({type:'end',transform:v=>'\n'+v.trim().split('\n').map(l=>'> '+l).join('\n')+'\n\n'});
   tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
   tasks.push({type:'begin'});
   continue;
  }
  if(tag==='p'){
   tasks.push({type:'raw',value:'\n\n'});
   tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
   continue;
  }
  if(tag==='br'){append('  \n');continue;}
  tasks.push({type:'nodes',nodes:children,depth,nesting:nesting+1});
 }
 if(buffers.length!==1)throw new Error('Invalid Markdown conversion state');
 return buffers[0].parts.join('').replace(/\n{3,}/g,'\n\n').trim();
}
function plainText(html){
 const parts=[],stack=parseFragment(sanitizeHTML(html)).childNodes.slice().reverse();
 while(stack.length){
  const n=stack.pop();
  if(typeof n==='string'){parts.push(n);continue;}
  if(n.nodeName==='#text'){parts.push(n.value);continue;}
  if(n.tagName==='table'){
   const rows=n.childNodes.find(c=>c.tagName==='tbody')?.childNodes.filter(c=>c.tagName==='tr')||[];
   parts.push(rows.map(row=>row.childNodes.filter(c=>c.tagName==='td').map(cell=>{const out=[],todo=[...cell.childNodes].reverse();while(todo.length){const x=todo.pop();if(x.nodeName==='#text')out.push(x.value);else if(x.tagName==='br')out.push(' ');else{for(const c of [...(x.childNodes||[])].reverse())todo.push(c);}}return out.join('').replace(/[\t\r\n]/g,' ');}).join('\t')).join('\n')+'\n');continue;
  }
  if(n.tagName==='li'&&n.parentNode?.attrs?.some(a=>a.name==='data-checklist'&&a.value==='1'))parts.push(n.attrs?.some(a=>a.name==='data-checked'&&a.value==='1')?'- [x] ':'- [ ] ');
  if(/^(p|h[1-6]|li|ul|ol|blockquote|br)$/.test(n.tagName||''))stack.push('\n');
  const children=n.childNodes||[];for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
 }
 return parts.join('').replace(/\n{3,}/g,'\n\n').trim();
}
function exportHTML(title,html){return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+escapeText(title)+'</title><style>ul[data-checklist="1"]{list-style:none;padding-left:1.5em}ul[data-checklist="1"]>li::before{content:"☐ ";margin-left:-1.5em}ul[data-checklist="1"]>li[data-checked="1"]{text-decoration:line-through;opacity:.65}ul[data-checklist="1"]>li[data-checked="1"]::before{content:"☑ "}table{border-collapse:collapse}td{border:1px solid #999;padding:5px;vertical-align:top}</style>'+sanitizeHTML(html);}
module.exports={sanitizeHTML,markdown,plainText,exportHTML};
