'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {safeLink,autoLinkCandidate,serialize,MAX_HTML,MAX_NODES,MAX_DEPTH}=require('../content-policy');
const {sanitizeHTML}=require('../html-content');

test('external links allow only safe HTTP(S) and valid single-address mailto URLs',()=>{
 assert.equal(safeLink('https://example.com'),'https://example.com/');
 assert.equal(safeLink('http://example.com/path'),'http://example.com/path');
 assert.equal(safeLink('mailto:person@example.com'),'mailto:person@example.com');
 for(const url of ['javascript:alert(1)','data:text/html,x','file:///C:/secret','https://user:pass@example.com','https://example.com\\evil','mailto:not-an-address'])assert.equal(safeLink(url),'',url);
});

test('auto-link candidates support international and multi-label domains without linking incomplete hosts',()=>{
 assert.equal(autoLinkCandidate('example.com'),'https://example.com/');
 assert.equal(autoLinkCandidate('www.example.com.au'),'https://www.example.com.au/');
 assert.equal(autoLinkCandidate('https://www.example.co.uk/path'),'https://www.example.co.uk/path');
 assert.equal(autoLinkCandidate('https://example.com.ru'),'https://example.com.ru/');
 assert.equal(autoLinkCandidate('https://site'),'');
 assert.equal(autoLinkCandidate('https://site.'),'');
 assert.equal(autoLinkCandidate('plainword'),'');
});

test('HTML sanitizer strips active content, event attributes, unsafe URLs and unsafe CSS',()=>{
 const html=sanitizeHTML('<p onclick="alert(1)" style="background-image:url(javascript:alert(1));color:red">Safe<script>alert(1)</script><img src=x onerror="alert(1)"></p><a href="javascript:alert(1)" onclick="alert(1)">bad</a><a href="https://example.com" onclick="alert(1)">good</a>');
 assert.doesNotMatch(html,/<script|<img|onclick|onerror|javascript:|background-image|color:red/i);
 assert.match(html,/Safe/);
 assert.match(html,/<a>bad<\/a>/);
 assert.match(html,/href="https:\/\/example\.com\/" target="_blank" rel="noopener noreferrer"/);
});

test('safe inline colors and generated-link metadata survive canonical serialization',()=>{
 const html=sanitizeHTML('<p><span style="color:#abc;background-color:#123">text</span><a href="https://example.com" data-auto-link="1">example.com</a></p>');
 assert.match(html,/color: rgb\(170, 187, 204\)/);
 assert.match(html,/background-color: rgb\(17, 34, 51\)/);
 assert.match(html,/data-auto-link="1"/);
});

test('HTML input, nesting, node count and serialized output are bounded',()=>{
 assert.throws(()=>sanitizeHTML('x'.repeat(MAX_HTML+1)),/HTML limit/);
 assert.throws(()=>sanitizeHTML('<blockquote>'.repeat(MAX_DEPTH+1)+'x'+'</blockquote>'.repeat(MAX_DEPTH+1)),/HTML nesting limit/);
 assert.throws(()=>sanitizeHTML('<span></span>'.repeat(MAX_NODES+1)),/HTML node limit/);
 assert.throws(()=>sanitizeHTML('&'.repeat(1_100_000)),/HTML limit/);
});

test('table spans and malformed nested table structure are not accepted',()=>{
 assert.throws(()=>sanitizeHTML('<table><tbody><tr><td colspan="2">x</td></tr></tbody></table>'),/Unsupported cell span/);
 const el=(tag,children=[])=>{const n={tagName:tag,nodeType:1,namespaceURI:'http://www.w3.org/1999/xhtml',childNodes:[],getAttribute:()=>null};for(const child of children){child.parentNode=n;n.childNodes.push(child);}return n;};
 const nested=el('td'),cell=el('td',[nested]),row=el('tr',[cell]),body=el('tbody',[row]),table=el('table',[body]);table.parentNode={tagName:'fragment',childNodes:[table]};
 assert.throws(()=>serialize({childNodes:[table]}),/Invalid table structure/);
});
