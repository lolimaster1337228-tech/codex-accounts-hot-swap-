'use strict';
(() => {
  const {contextBridge,ipcRenderer}=require('electron');
  contextBridge.exposeInMainWorld('codexAccounts',{
    nativeRemovalConfirmation:true,
    list:()=>ipcRenderer.invoke('ca2:list'),
    switch:id=>ipcRenderer.invoke('ca2:switch',id),
    add:()=>ipcRenderer.invoke('ca2:add'),
    remove:id=>ipcRenderer.invoke('ca2:remove',id),
  });
})();
