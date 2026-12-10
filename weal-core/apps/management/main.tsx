import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useWorkbench} from '../desktop/src/hooks/useWorkbench';
import {useOnboarding} from '../desktop/src/hooks/useOnboarding';
import {DesktopLockGate} from '../desktop/src/components/DesktopLock';
import {StartupGate} from '../desktop/src/components/StartupGate';
import {Chat} from '../desktop/src/pages/Chat';
import {Connections} from '../desktop/src/pages/Connections';
import {Library} from '../desktop/src/pages/Library';
import {Outbox} from '../desktop/src/pages/Outbox';
import {Audio} from '../desktop/src/pages/Audio';
import {ApiSettings} from '../desktop/src/pages/ApiSettings';
import {Onboarding} from '../desktop/src/pages/Onboarding';
import {FirstRun} from '../desktop/src/pages/FirstRun';
import {StorageManager} from '../desktop/src/pages/StorageManager';
import {Diagnostics} from '../desktop/src/pages/Diagnostics';
import {DesktopPreferences} from '../desktop/src/pages/DesktopPreferences';
import {AppLockSettings} from '../desktop/src/components/DesktopLock';
import {WeChatScreenCaptureCheck} from '../desktop/src/pages/WeChatScreenCaptureCheck';
import {Capabilities} from '../desktop/src/pages/Capabilities';
import '../desktop/src/styles.css';
import '../desktop/src/archive.css';
import '../desktop/src/usability.css';
import '../desktop/src/workbench.css';
import './weal.css';
const sections=[['history','会话'],['connect','连接与资料'],['library','资料库'],['outbox','完整发送队列'],['audio','音频与模型'],['api','API 与授权'],['settings','运行设置'],['capabilities','全部能力']] as const;
function Workspace(){
 const w=useWorkbench(), setup=useOnboarding(w);
 const mac=w.data.status.platform==='darwin';
 const [page,setPage]=useState<string>('history');
 const [firstRun,setFirstRun]=useState(false);
 const [settings,setSettings]=useState('desktop');
 function go(next:string){setPage(next);if(setup.visible)void setup.close();}
 return <div className="weal-management"><nav className="weal-tabs" aria-label="管理工具分类">{sections.map(([id,name])=><button className={'button '+(id===page?'primary':'')} aria-pressed={id===page} key={id} onClick={()=>go(id)}>{name}</button>)}<button className="button" disabled={w.busy} onClick={()=>void w.act()}>刷新</button></nav>
 {w.error&&<p role="alert" className="error-notice">{w.error}</p>}
 {!w.loaded?<p role="status">正在读取 WeAL 服务</p>:!mac&&firstRun?<FirstRun workbench={w} finish={target=>{setFirstRun(false);go(target);}}/>:!mac&&setup.visible?<Onboarding flow={setup} navigate={go}/>:<div className="weal-tool-content">
 {page==='history'&&<Chat {...w} onConnect={()=>go('connect')}/>}
 {page==='connect'&&<>{!mac&&<div className="weal-actions"><button className="button" onClick={()=>setFirstRun(true)}>自动设置微信</button><button className="button" onClick={()=>void setup.open()}>历史快照导入与进度</button></div>}<Connections {...w}/></>}
 {page==='library'&&<Library {...w}/>}{page==='outbox'&&<Outbox {...w}/>}{page==='audio'&&<Audio {...w}/>}{page==='api'&&<ApiSettings {...w}/>}{page==='capabilities'&&<Capabilities {...w}/>}
 {page==='settings'&&<><nav className="weal-tabs" aria-label="运行设置分类">{[['desktop','本机运行'],['storage','存储'],['lock','隐私与应用锁'],['diagnostics','诊断']].map(([id,name])=><button key={id} className={'button '+(settings===id?'primary':'')} onClick={()=>setSettings(id)}>{name}</button>)}</nav>{settings==='desktop'&&<DesktopPreferences mac={mac}/>}{settings==='storage'&&<StorageManager mac={mac}/>}{settings==='lock'&&<AppLockSettings mac={mac}/>}{settings==='diagnostics'&&<>{!mac&&<WeChatScreenCaptureCheck/>}<Diagnostics/></>}</>}
 </div>}</div>;
}
createRoot(document.getElementById('root')!).render(<StartupGate><DesktopLockGate mac={navigator.platform.startsWith('Mac')}><Workspace/></DesktopLockGate></StartupGate>);
