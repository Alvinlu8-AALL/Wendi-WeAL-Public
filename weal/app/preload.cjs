const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('appearance',{load:()=>ipcRenderer.invoke('appearance:load'),save:v=>ipcRenderer.invoke('appearance:save',v)});
contextBridge.exposeInMainWorld('speech',{choose:()=>ipcRenderer.invoke('speech:choose')});
contextBridge.exposeInMainWorld('backend',{mac:process.platform==='darwin',version:process.argv.find(arg=>arg.startsWith('--weal-public-version='))?.slice('--weal-public-version='.length)||'',action:(op,payload)=>ipcRenderer.invoke('backend:action',op,payload),onNavigate:callback=>{ipcRenderer.on('backend:navigate',(_event,page)=>{if(page==='messages')callback(page);});}});
contextBridge.exposeInMainWorld('management',{command:(name,args)=>ipcRenderer.invoke('management:command',name,args),onEvent:callback=>{const handler=(_event,value)=>callback(value);ipcRenderer.on('management:event',handler);return ()=>ipcRenderer.removeListener('management:event',handler);}});
