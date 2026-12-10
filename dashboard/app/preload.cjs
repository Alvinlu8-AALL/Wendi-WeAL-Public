const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopBridge', {platform:process.platform,publicSetup:{action:(action,payload)=>ipcRenderer.invoke('public:setup',{action,payload})},
  logs:{read:source=>ipcRenderer.invoke('runtime-log:read',source)},
  appearance:{load:()=>ipcRenderer.invoke('appearance:load'),save:value=>ipcRenderer.invoke('appearance:save',value)},
  personas:{action:(action,payload)=>ipcRenderer.invoke('personas:action',{action,payload})},
  music:{action:(action,payload)=>ipcRenderer.invoke('music:action',{action,payload})},
  media:{action:(action,payload)=>ipcRenderer.invoke('media:action',{action,payload})},
  memory:{action:(action,payload)=>ipcRenderer.invoke('memory:action',{action,payload})},
  examples:{action:(action,payload)=>ipcRenderer.invoke('examples:action',{action,payload})},
  ai: { action: (action,payload) => ipcRenderer.invoke('ai:action', {action,payload}) },
  wechat: {
    action: (action,payload) => ipcRenderer.invoke('wechat:action', { action, payload }),
    onStatus: callback => { ipcRenderer.on('wechat:status', (_event,status) => callback(status)); }
  },
  load: () => ipcRenderer.invoke('desktop', { action: 'load' }),
  postMessage: message => ipcRenderer.invoke('desktop', message),
  onAction: callback => {
    ipcRenderer.on('ui:action', (_event, action) => {
      if (['import', 'export'].includes(action)) callback(action);
    });
  }
});
