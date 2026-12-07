'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('capture',Object.freeze({bootstrap:()=>ipcRenderer.invoke('capture:bootstrap'),draft:d=>ipcRenderer.invoke('capture:draft',d),save:d=>ipcRenderer.invoke('capture:save',d),discard:id=>ipcRenderer.invoke('capture:discard',id),close:()=>ipcRenderer.send('capture:close'),onFlush:fn=>ipcRenderer.on('capture:flush',(_e,d)=>fn(d)),ack:(token,ok)=>ipcRenderer.send('capture:flushed',{token,ok})}));
