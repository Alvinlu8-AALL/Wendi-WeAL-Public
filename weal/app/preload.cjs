const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('appearance',{load:()=>ipcRenderer.invoke('appearance:load'),save:v=>ipcRenderer.invoke('appearance:save',v)});
contextBridge.exposeInMainWorld('speech',{choose:()=>ipcRenderer.invoke('speech:choose')});
contextBridge.exposeInMainWorld('backend',{action:(op,payload)=>ipcRenderer.invoke('backend:action',op,payload),onNavigate:callback=>{ipcRenderer.on('backend:navigate',(_event,page)=>{if(page==='messages')callback(page);});}});
