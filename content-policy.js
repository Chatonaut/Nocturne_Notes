'use strict';
// Shared canonical v3 HTML allowlist. Active elements remain prohibited.
(function(root){
 const MAX_HTML=5_000_000,MAX_NODES=100_000,MAX_DEPTH=4096;
 const tags=new Set(['p','div','br','strong','b','em','i','u','s','strike','del','h1','h2','h3','h4','h5','h6','ul','ol','li','a','span','font','blockquote','table','tbody','tr','td']);
 const blocked=new Set(['script','style','svg','iframe','object','embed','img','link','meta','form','input','button','video','audio','math','textarea','template','noscript','base','select','option','canvas']);
 const aliases={div:'p',b:'strong',i:'em',strike:'s',del:'s',font:'span'};
 const esc=s=>String(s).replace(/&/g,'&amp;').replace(/\u00a0/g,'&nbsp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const attr=s=>esc(s).replace(/"/g,'&quot;');
 function safeLink(raw){
  if(typeof raw!=='string'||raw.length>8192||/[\u0000-\u0020\u007f\\]/u.test(raw)||!/^(https?:\/\/|mailto:)/i.test(raw))return '';
  try{
   const u=new URL(raw);
   if(u.protocol==='http:'||u.protocol==='https:'){
    if(!u.hostname||u.username||u.password)return '';
    return u.href;
   }
   if(u.protocol==='mailto:'){
    let address;try{address=decodeURIComponent(u.pathname);}catch{return '';}
    if(!/^[^\s@<>]+@[^\s@<>]+(?:\.[^\s@<>]+)+$/u.test(address))return '';
    return u.href;
   }
   return '';
  }catch{return '';}
 }
 // Recognize a domain syntactically; no DNS queries, tracking, or network access.
 function autoLinkCandidate(raw){
  if(typeof raw!=='string'||raw.length>8192||/[\s\u0000-\u001f\u007f\\<>"']/u.test(raw))return '';
  const domain=value=>{
   try{
    const u=new URL('https://'+value);if(u.username||u.password)return false;
    const labels=u.hostname.split('.');
    return labels.length>=2&&labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))&&/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i.test(labels.at(-1));
   }catch{return false;}
  };
  if(/^https?:\/\//i.test(raw)){const link=safeLink(raw);if(!link)return '';try{return domain(new URL(link).hostname)?link:'';}catch{return '';}}
  if(/^[^\s@?&#:/]+@[^\s@/?#]+$/u.test(raw)&&domain(raw.slice(raw.indexOf('@')+1)))return safeLink('mailto:'+raw);
  if(raw.includes('@')||/^[a-z][a-z0-9+.-]*:\/\//i.test(raw))return '';
  return domain(raw)?safeLink('https://'+raw):'';
 }
 function safeColor(raw){
  const v=String(raw||'').trim();
  if(/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(v)){const h=v.slice(1),f=h.length===3?[...h].map(c=>c+c).join(''):h;return 'rgb('+[0,2,4].map(i=>parseInt(f.slice(i,i+2),16)).join(', ')+')';}
  const m=/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(v);
  return m&&m.slice(1).every(n=>Number(n)<=255)?'rgb('+m.slice(1).map(Number).join(', ')+')':'';
 }
 const get=(n,k)=>n.getAttribute?n.getAttribute(k):n.attrs?.find(a=>a.name===k&&!a.namespace)?.value;
 const elementChildren=n=>Array.from(n.childNodes||[]).filter(x=>x.tagName);
 const tagOf=n=>String(n?.tagName||'').toLowerCase();
 function checkStructure(container){
  const stack=Array.from(container.childNodes||[]).map(n=>({n,insideTable:false,insideChecklist:false,depth:1}));
  let cells=0,nodes=0;
  while(stack.length){
   const {n,insideTable,insideChecklist,depth}=stack.pop();
   if(++nodes>MAX_NODES)throw Error('HTML node limit');
   if(depth>MAX_DEPTH)throw Error('HTML nesting limit');
   const tag=tagOf(n);
   if(!tag||blocked.has(tag)||(n.namespaceURI&&n.namespaceURI!=='http://www.w3.org/1999/xhtml'))continue;
   const parent=tagOf(n.parentNode);
   const checklist=tag==='ul'&&get(n,'data-checklist')==='1';
   if(tag==='ul'&&get(n,'data-checklist')!=null&&!checklist)throw Error('Invalid checklist marker');
   if(tag==='li'&&parent==='ul'&&get(n.parentNode,'data-checklist')==='1'){
    const checked=get(n,'data-checked');
    if(checked!=null&&checked!=='0'&&checked!=='1')throw Error('Invalid checked state');
   }
   if(['td','th'].includes(tag)&&(get(n,'colspan')!=null||get(n,'rowspan')!=null))throw Error('Unsupported cell span');
   if(insideChecklist&&['ul','ol','table'].includes(tag))throw Error('Invalid nested checklist structure');
   if(checklist&&elementChildren(n).some(x=>tagOf(x)!=='li'))throw Error('Invalid checklist children');
   if(['tbody','tr','td'].includes(tag)&&!insideTable)throw Error('Invalid detached table element');
   if((tag==='tbody'&&parent!=='table')||(tag==='tr'&&parent!=='tbody')||(tag==='td'&&parent!=='tr'))throw Error('Invalid table structure');
   if(tag==='table'){
    if(insideTable)throw Error('Nested table');
    const body=elementChildren(n);
    if(body.length!==1||tagOf(body[0])!=='tbody')throw Error('Invalid table body');
    const rows=elementChildren(body[0]);
    if(rows.length<1||rows.length>100||rows.some(x=>tagOf(x)!=='tr'))throw Error('Invalid rows');
    const width=elementChildren(rows[0]).length;
    if(width<1||width>10||rows.some(row=>elementChildren(row).length!==width||elementChildren(row).some(cell=>tagOf(cell)!=='td')))throw Error('Invalid columns');
    cells+=rows.length*width;
    if(cells>3000)throw Error('Cell budget exceeded');
   }
   for(const child of Array.from(n.childNodes||[]))stack.push({n:child,insideTable:insideTable||tag==='table',insideChecklist:insideChecklist||checklist,depth:depth+1});
  }
 }
 function serialize(container){
  checkStructure(container);
  const parts=[],stack=Array.from(container.childNodes||[]).reverse();let outputLength=0;
  const push=value=>{outputLength+=value.length;if(outputLength>MAX_HTML)throw Error('HTML limit');parts.push(value);};
  while(stack.length){
   const n=stack.pop();
   if(typeof n==='string'){push(n);continue;}
   if(n.nodeType===3||n.nodeName==='#text'){push(esc(n.value??n.textContent??''));continue;}
   const tag=String(n.tagName||'').toLowerCase();
   if(!tag||blocked.has(tag)||(n.namespaceURI&&n.namespaceURI!=='http://www.w3.org/1999/xhtml'))continue;
   const dest=tags.has(tag)?(Object.hasOwn(aliases,tag)?aliases[tag]:tag):'span';
   let attrs='';
   if(dest==='a'){const href=safeLink(get(n,'href'));if(href)attrs=' href="'+attr(href)+'" target="_blank" rel="noopener noreferrer"'+(get(n,'data-auto-link')==='1'?' data-auto-link="1"':'');}
   if(dest==='ul'&&get(n,'data-checklist')==='1')attrs=' data-checklist="1"'+(get(n,'data-checklist-origin')==='list'?' data-checklist-origin="list"':'');
   if(dest==='li'&&tagOf(n.parentNode)==='ul'&&get(n.parentNode,'data-checklist')==='1')attrs=' data-checked="'+(get(n,'data-checked')==='1'?'1':'0')+'"';
   if(dest==='span'&&(tag==='font'||tag==='span')){
    const m=/(?:^|;)\s*color\s*:\s*([^;]+)\s*(?:;|$)/i.exec(get(n,'style')||'');
    const c=safeColor(tag==='font'?get(n,'color'):m?.[1]);
    const bg=/(?:^|;)\s*background-color\s*:\s*([^;]+)\s*(?:;|$)/i.exec(get(n,'style')||'');
    const b=tag==='span'?safeColor(bg?.[1]):'';
    const properties=[c?'color: '+c+';':'',b?'background-color: '+b+';':''].filter(Boolean);
    if(properties.length)attrs=' style="'+properties.join(' ')+'"';
   }
   push('<'+dest+attrs+'>');if(dest==='br')continue;
   stack.push('</'+dest+'>');const children=n.childNodes||[];for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
  }
  return parts.length?parts.join(''):'<p></p>';
 }
 function sanitizeDOM(html){const raw=String(html||'');if(raw.length>MAX_HTML)throw Error('HTML limit');const t=document.createElement('template');t.innerHTML=raw;return serialize(t.content);}
 const api=Object.freeze({serialize,sanitizeDOM,safeLink,autoLinkCandidate,safeColor,escapeText:esc,MAX_HTML,MAX_NODES,MAX_DEPTH});
 if(typeof module==='object'&&module.exports)module.exports=api;else root.NocturneContent=api;
})(typeof window==='object'?window:globalThis);
