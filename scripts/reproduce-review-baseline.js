'use strict';
// Run focused regression checks against the immutable reference source.
// Known failures must be the intended assertions, not a launch/setup error.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),reference=path.resolve(root,'_baseline');
const electron=require(require.resolve('electron',{paths:[reference]}));
const env={...process.env,NOCTURNE_REVIEW_ROOT:reference};
const cases=[
 {name:'atomic creation and alias crash recovery',exe:process.execPath,args:['--test','--test-name-pattern=review: (atomic ordinary note creation|alias crash recovery)',path.join(root,'tests/review-regressions.test.js')],markers:['atomic note creation rollback','recovery must follow the junction after crash']},
 {name:'browser preview',exe:electron,args:[path.join(root,'scripts/test-review-browser.js')],markers:['browser import sanitization','"exportSafe":false']},
 {name:'sidebar preference',exe:electron,args:[path.join(root,'scripts/test-review-sidebar.js')],markers:['sidebar preference rollback']}
];
const report=[];
for(const c of cases){
 const p=spawnSync(c.exe,c.args,{cwd:reference,env,encoding:'utf8',timeout:180000});
 assert.ifError(p.error);const output=(p.stdout||'')+'\n'+(p.stderr||'');console.log(c.name+' REFERENCE\n'+output);
 assert.equal(p.status,1,c.name+' reference must fail the intended regression tests');
 for(const marker of c.markers)assert.ok(output.includes(marker),c.name+' missing expected assertion: '+marker);
 report.push({name:c.name,referenceFailedAsExpected:true,markers:c.markers});
}
fs.writeFileSync(path.join(root,'review-regressions-baseline.json'),JSON.stringify(report,null,2));
