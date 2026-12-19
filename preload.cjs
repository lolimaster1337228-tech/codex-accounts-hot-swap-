'use strict';
(() => {
  const {contextBridge,ipcRenderer}=require('electron');
  contextBridge.exposeInMainWorld('codexAccounts',{
    nativeRemovalConfirmation:true,
    list:()=>ipcRenderer.invoke('ca2:list'),
    settings:()=>ipcRenderer.invoke('ca2:settings'),
    saveSettings:value=>ipcRenderer.invoke('ca2:saveSettings',value),
    onLimitsUpdated:listener=>ipcRenderer.on('ca2:limitsUpdated',()=>listener()),
    switch:id=>ipcRenderer.invoke('ca2:switch',id),
    add:()=>ipcRenderer.invoke('ca2:add'),
    remove:id=>ipcRenderer.invoke('ca2:remove',id),
    exportAccount:id=>ipcRenderer.invoke('ca2:export',id),
    importAccount:()=>ipcRenderer.invoke('ca2:import'),
  });
})();
