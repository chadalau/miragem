// preload.cjs - ponte segura (contextBridge) entre o renderer compartilhado e o processo principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('MiragemNative', {
  platform: 'electron',
  call: async (method, params) => {
    const res = await ipcRenderer.invoke('miragem:call', String(method), params || {});
    if (res && res.__error) throw new Error(res.__error);
    return res;
  },
});
