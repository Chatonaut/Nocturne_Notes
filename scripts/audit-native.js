'use strict';
// Public advisory lookups for pinned open-source components only. No project data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'native-audit.json');
const sqliteVersion='3.54.1';
const readJSON=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const reviewedSources={
  "assets/approved-logo-original.png": "6e07ee24204c63bb047360bbb91a54191982e97f",
  "assets/nocturne-brand-mark.png": "18b91edf7b176d51d0dbafcc12804ab88b73923c",
  "assets/nocturne-notes-logo.png": "e722d7395c6386492abaf609a43c07f6ea3f164e",
  "assets/nocturne-notes.ico": "4d66978dffb33a22bc8e7d6b143c3b8165fb232f",
  "brand.css": "4f5a57e35f9658580a8ad3e7cb3a5d9b68b2c4e5",
  "build/installer.nsh": "2be43bad6687b49d0248d779185a152c8028df4c",
  "capture-preload.js": "0746bab7a6a11a910fc3a3ad49aa07262d29ef06",
  "capture.css": "2a2c93c6713ef02db2b9508475f479bae148d81c",
  "capture.html": "f420c6f75242a9a69b3f5b3482ba0b1215b12f51",
  "capture.js": "b7b77988e32515daf3b994b8642404b514ad697c",
  "cipher-db.js": "aa0ffcda1cdf305abc20db787409adb3d66b4300",
  "content-policy.js": "870f55af01aa1eb2891774230b232c706ee31f4d",
  "corner-resize.js": "a84b246478a2300fe50e3e8b5dc69638ee9c8ba2",
  "docx-import.js": "0219dcb5d285510dcc99d88e3ad5b729f945fe6f",
  "drafts.js": "9dd791e2a5f39f02c6cfb9d3b6258f02fbb69c04",
  "features.css": "d1cec2b39b5767f29d7a3aae70918149e546bfa9",
  "html-content.js": "2b02ed8e09deb0d79b36f57ceef05476e0f77f30",
  "i18n.js": "b87dff23bb3081a877fc9df4802114b7dd09d673",
  "index.html": "5b6742a40c3724e8052844a21156ce55a58ba808",
  "ipc-contract.js": "3a682b2a08c5b0d613c2064b5d761c4618f7e7c1",
  "main.js": "bb9e2fe66021603c759d21ea208e339c1a327115",
  "native/binding.gyp": "f0f07a23ef8ff3dd71a537a440662c45cc5e4fa4",
  "native/cipher.cc": "b0ea7970d77068d0446f505853e793408104f010",
  "package-lock.json": "189b29aaeaae5016056c414aec30bfa07a80496b",
  "package.json": "79179aae405836dff8f4e058c71ba47f99e8c58c",
  "preload.js": "237fe0cea65a16671719f473fbfc33ceff7fb70e",
  "preview-api.js": "c4aaf21bf65c3e247bfe996362199c67572df7c4",
  "project-files.js": "b3da1bb054137f4e5e650cd9745bdbb0d6fd8691",
  "recovery.js": "aeb786bbf5d3506141a88ae920b4b3d8e0f9ac40",
  "renderer.js": "434b072d359a38c4332cecc614871d67a41d917a",
  "scripts/build-sqlcipher.ps1": "2d5baa0d2c33357c5d870b810fbed552cd1c1e36",
  "scripts/prepare-windows-icon.py": "e7dc6a206dbbaf8b1ec28993ed3f62fcce7e63be",
  "search.js": "8b1cee802e1b90f1d10d6f09e2b000292f539dac",
  "settings.js": "3b8ff807bda50c96442366a351f2397ea2ae9021",
  "storage-v3.js": "f580039e1908c06c80ae64fa1df67c018839046e",
  "styles.css": "d65d7069520ed7d028f78c8dbb1c314f25bcb767",
  "undo-buffer.js": "c1062757ee8526cc8cbaa7f04198811dc24468e2",
  "v3-services.js": "961ca76902ffd0e0482ea6911d67ffc8feb702d3",
  "window-shape.js": "5a055f416c6c138c52875820c302583ae515e33e",
  "windows-shell.css": "9da091bcc11f7b12049f331326b96e9fdce63f15"
};
function verifyScope(){
 for(const [file,sha] of Object.entries(reviewedSources))assert.equal(git('hash-object','--path='+file,file),sha,'Native applicability review required: '+file);
 const binding=readJSON('native/binding.gyp');
 assert.equal(binding.targets.length,1);
 assert.deepEqual(binding.targets[0].sources,['cipher.cc','vendor/sqlite3.c']);
 const pkg=readJSON('package.json');
 assert.ok(pkg.build.files.includes('storage-v3.js'));
 assert.equal(pkg.dependencies?.sqlite3,undefined);
 assert.equal(pkg.dependencies?.['better-sqlite3'],undefined);
}
function verifyRuntime(){
 const report=readJSON('native-audit.json'),runtime=readJSON('native-runtime.json');
 assert.equal(report.status,'passed-preflight');
 assert.deepEqual(report.pins,pins);
 assert.equal(runtime.sqlite,sqliteVersion,'Embedded SQLite differs from audited version');
 assert.equal(runtime.cipher,'4.20.0 community');
 assert.equal(runtime.provider,'openssl');
 assert.match(runtime.providerVersion,/^OpenSSL 3\.6\.5(?:\s|$)/);
 assert.equal(runtime.memorySecurity,'1');
 assert.equal(runtime.electron,readJSON('package.json').devDependencies.electron);
 if(report.dispositions.length)verifyScope();
 report.runtime=runtime;report.status='passed-runtime';fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
 console.log('PASS actual native runtime matches audited versions');
}
const pins=[
 {name:'OpenSSL',version:'3.6.5',commit:'c8bd5a57108599ac650bbae77fcabe3109dab2e8',vendor:'openssl',product:'openssl'},
 {name:'SQLCipher',version:'4.20.0',commit:'355d4db92d3404e71faa8088d071a71d767807f4',vendor:'zetetic',product:'sqlcipher'},
 {name:'Embedded SQLite',version:sqliteVersion,vendor:'sqlite',product:'sqlite'}
];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function request(url,options={}){
 let last;
 for(let attempt=0;attempt<3;attempt++){
  try{const r=await fetch(url,{...options,signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('HTTP '+r.status);return await r.json();}
  catch(e){last=e;if(attempt<2)await sleep(4000*(attempt+1));}
 }
 throw last;
}
async function run(){
 const report={checkedAt:new Date().toISOString(),pins,status:'pending',runtime:null,coverage:'OSV commit and NVD exact-version CPE matches only; missing upstream database coverage is not proof of safety.',osv:[],nvd:[],dispositions:[],blocking:[],errors:[]};
 // The upstream SQLCipher source is checked out before this preflight.
 assert.equal(git('-C','_sqlcipher','rev-parse','HEAD'),pins[1].commit);
 assert.equal(fs.readFileSync(path.join(root,'_sqlcipher','VERSION'),'utf8').trim(),sqliteVersion);
 try{
  const components=pins.filter(p=>p.commit);
  const result=await request('https://api.osv.dev/v1/querybatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({queries:components.map(p=>({commit:p.commit}))})});
  if(!Array.isArray(result.results)||result.results.length!==components.length)throw Error('Unexpected OSV result');
  report.osv=components.map((p,i)=>({name:p.name,ids:(result.results[i].vulns||[]).map(v=>v.id)}));
 }catch(e){report.errors.push('OSV: '+e.message);}
 for(const p of pins){
  try{
   const cpe='cpe:2.3:a:'+p.vendor+':'+p.product+':'+p.version+':*:*:*:*:*:*:*';
   const url='https://services.nvd.nist.gov/rest/json/cves/2.0?cpeName='+encodeURIComponent(cpe)+'&isVulnerable';
   const r=await request(url);
   if(!Number.isInteger(r.totalResults)||!Array.isArray(r.vulnerabilities)||r.totalResults!==r.vulnerabilities.length)throw Error('Unexpected or incomplete NVD result');
   report.nvd.push({name:p.name,cpe,total:r.totalResults,ids:r.vulnerabilities.map(v=>v.cve.id)});
  }catch(e){report.errors.push('NVD '+p.name+': '+e.message);}
  await sleep(6500);
 }
 for(const row of report.osv)for(const id of row.ids)report.blocking.push({source:'OSV',component:row.name,id});
 for(const row of report.nvd)for(const id of row.ids){
  if(row.name==='Embedded SQLite'&&row.cpe==='cpe:2.3:a:sqlite:sqlite:3.54.1:*:*:*:*:*:*:*'&&id==='CVE-2026-119586'){
   try{
    verifyScope();
    report.dispositions.push({id,component:row.name,version:sqliteVersion,status:'not_affected',reason:'The cited SQLite advisory covers the sqlite3 CLI .recover dot-command. No CLI is built: binding.gyp compiles only cipher.cc and vendor/sqlite3.c. The audited package verifier checks the native payload and executable allowlist.',source:'https://www.sqlite.org/cves.html',advisory:'https://nvd.nist.gov/vuln/detail/CVE-2026-119586',reviewedAt:'2026-12-07',reviewedSources,packageCheck:'pending'});
   }catch(e){report.errors.push('CVE-2026-119586 applicability: '+e.message);report.blocking.push({source:'NVD',component:row.name,id});}
  }else report.blocking.push({source:'NVD',component:row.name,id});
 }
 report.status=report.errors.length||report.blocking.length?'blocked':'passed-preflight';
 fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
 if(report.status==='blocked')throw Error('Native advisory review incomplete or findings require manual review');
}
if(process.argv.includes('--verify-runtime')){
 try{verifyRuntime();}catch(e){console.error(e);process.exitCode=1;}
}else run().catch(e=>{console.error(e);process.exitCode=1;});
