const {BrowserWindow,screen}=require('electron');
let notice;
module.exports=function showNativeNotice(value){
 if(notice&&!notice.isDestroyed()){notice.close();notice=null;}
 if(!value)return;
 const area=screen.getPrimaryDisplay().workArea;
 const ready=value.kind==='ready';
 const width=ready?124:470, height=ready?46:125;
 notice=new BrowserWindow({width,height,x:area.x+area.width-width-16,y:area.y+area.height-height-16,frame:false,alwaysOnTop:true,focusable:false,skipTaskbar:true,show:false,resizable:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
 const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{margin:0;padding:16px;background:#eaf8fc;color:#16526a;font:15px Microsoft YaHei UI}b{display:block;margin:8px 0;font-size:20px}small{color:#4e7180}.ready{box-sizing:border-box;height:100vh;display:grid;place-items:center;padding:0;font-family:"Microsoft YaHei UI",sans-serif}.ready b{margin:0;font-size:20px;line-height:1.3;white-space:nowrap}</style><body'+(ready?' class="ready"':'')+'>'+(ready?'<b>温迪已连接</b>':'<strong>温迪 · 微信原生通道</strong><b>'+esc(value.text)+'</b><small>电脑无需切换窗口；此提示不需要点击。</small>');
 const current=notice;current.once('ready-to-show',()=>{if(current.isDestroyed())return;current.showInactive();setTimeout(()=>{if(!current.isDestroyed())current.close();},ready?4000:30000).unref();});current.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
};
