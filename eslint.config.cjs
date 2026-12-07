'use strict';
const readonly=names=>Object.fromEntries(names.split(' ').map(name=>[name,'readonly']));
const shared=readonly('console setTimeout clearTimeout setInterval clearInterval queueMicrotask URL URLSearchParams performance fetch AbortController AbortSignal TextEncoder TextDecoder structuredClone crypto Blob atob btoa');
const node=readonly('process Buffer require module exports __dirname __filename setImmediate clearImmediate');
const browser=readonly('window document navigator localStorage sessionStorage Node NodeFilter CSS Highlight ResizeObserver MutationObserver InputEvent Event MouseEvent KeyboardEvent PointerEvent ClipboardEvent DataTransfer DOMParser HTMLElement Element HTMLInputElement getComputedStyle requestAnimationFrame cancelAnimationFrame alert confirm location Image Range');
const pages=['renderer.js','capture.js','search.js','preview-api.js'];
const sharedModules=['content-policy.js','settings.js','i18n.js','undo-buffer.js'];
module.exports=[
 {ignores:['dist/**','node_modules/**','native/**','_sqlcipher/**','_vcpkg/**','_baseline/**','reference/**','coverage/**']},
 {files:['*.js','scripts/*.js','tests/*.js'],languageOptions:{ecmaVersion:'latest',sourceType:'commonjs',globals:shared},
  rules:{'no-undef':'error','no-dupe-keys':'error','no-dupe-args':'error','no-unreachable':'error','no-invalid-regexp':'error','no-unsafe-finally':'error','no-func-assign':'error','no-class-assign':'error','no-debugger':'error','no-unused-vars':['warn',{argsIgnorePattern:'^_',caughtErrors:'none'}]}},
 {files:['*.js','scripts/*.js','tests/*.js'],ignores:[...pages,...sharedModules,'preload.js','capture-preload.js'],languageOptions:{globals:node}},
 {files:['preload.js','capture-preload.js'],languageOptions:{globals:{...readonly('require process window document')}}},
 {files:pages,languageOptions:{sourceType:'script',globals:browser}},
 {files:sharedModules,languageOptions:{globals:{...browser,...readonly('module')}}},
 // These harnesses serialize callbacks to run inside the page.
 {files:['scripts/test-load.js','scripts/test-review-browser.js'],languageOptions:{globals:readonly('window document DOMParser')}}
];
