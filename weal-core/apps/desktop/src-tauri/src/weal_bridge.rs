//! Private inherited-pipe transport for WeAL. No network administrator endpoint.
use super::{AppError, DesktopState};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, io::{BufRead, BufReader, Read, Write}, sync::{Mutex, atomic::{AtomicBool, Ordering}}};
use tauri::{Emitter, Manager, State};
const MAX_REQUEST: u64 = 1024 * 1024;
const MAX_REPLY: usize = 64 * 1024 * 1024;
pub(super) fn enabled() -> bool { std::env::args_os().any(|a| a == "--weal-service") }
pub(super) struct Bridge { output: Mutex<std::io::Stdout>, pending: Mutex<HashSet<String>>, started: AtomicBool }
impl Default for Bridge {
 fn default()->Self{Self{output:Mutex::new(std::io::stdout()),pending:Mutex::new(HashSet::new()),started:AtomicBool::new(false)}}
}
impl Bridge {
 fn write(&self,value:Value)->Result<(),AppError>{
  let mut bytes=serde_json::to_vec(&value).map_err(|_|AppError::internal())?;
  if bytes.len()>MAX_REPLY{return Err(AppError::new("BRIDGE_SIZE","本机响应超过限制"));}
  bytes.push(b'\n');
  let mut out=self.output.lock().map_err(|_|AppError::internal())?;
  out.write_all(&bytes).and_then(|_|out.flush()).map_err(|_|AppError::new("BRIDGE_CLOSED","WeAL 界面连接已关闭"))
 }
}
#[derive(Clone,Deserialize,Serialize)]
#[serde(deny_unknown_fields)]
struct Request{id:String,command:String,#[serde(default)]args:Value}
pub(super) fn notify(app:&tauri::AppHandle,value:Value){
 if let Some(state)=app.try_state::<Bridge>(){let _=state.write(json!({"event":"notification","value":value}));}
}
#[tauri::command]
pub(super) fn weal_bridge_reply(state:State<'_,Bridge>,id:String,ok:bool,value:Value)->Result<(),AppError>{
 if !state.pending.lock().map_err(|_|AppError::internal())?.remove(&id){return Err(AppError::new("BRIDGE_UNKNOWN_REQUEST","未知本机请求"));}
 if let Err(e)=state.write(json!({"id":id,"ok":ok,"value":value})){
  state.write(json!({"id":id,"ok":false,"value":{"code":e.code,"message":"本机响应无法传输"}}))?;
 }
 Ok(())
}
#[tauri::command]
pub(super) fn weal_bridge_ready(app:tauri::AppHandle,state:State<'_,Bridge>)->Result<(),AppError>{
 if !enabled(){return Err(AppError::new("FORBIDDEN","此入口仅供 WeAL 使用"));}
 if state.started.swap(true,Ordering::SeqCst){return Ok(());}
 state.write(json!({"event":"ready","protocol":1}))?;
 std::thread::spawn(move||{
  let mut input=BufReader::new(std::io::stdin());
  loop{
   let mut line=Vec::new();
   let result=Read::by_ref(&mut input).take(MAX_REQUEST+1).read_until(b'\n',&mut line);
   if !matches!(result,Ok(n) if n>0&&n<=MAX_REQUEST as usize){break;}
   let Ok(request)=serde_json::from_slice::<Request>(&line)else{break};
   if request.id.is_empty()||request.id.len()>64||!request.id.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'-'){break;}
   let state=app.state::<Bridge>();
   if request.command.starts_with("weal_bridge_")||request.command.len()>80||!request.command.bytes().all(|c|c.is_ascii_lowercase()||c==b'_')||!request.args.is_object(){
    let _=state.write(json!({"id":request.id,"ok":false,"value":{"code":"INVALID_ARGUMENT","message":"无效本机命令"}}));continue;
   }
   let admitted=state.pending.lock().map(|mut ids|ids.len()<8&&ids.insert(request.id.clone())).unwrap_or(false);
   if !admitted{let _=state.write(json!({"id":request.id,"ok":false,"value":{"code":"BUSY","message":"本机请求队列已满"}}));continue;}
   if app.emit("weal:request",&request).is_err(){break;}
  }
  if let Some(state)=app.try_state::<DesktopState>(){state.application.enable_api(false);let _=state.native_provider.disconnect(None);}
  app.exit(0);
 });
 Ok(())
}
