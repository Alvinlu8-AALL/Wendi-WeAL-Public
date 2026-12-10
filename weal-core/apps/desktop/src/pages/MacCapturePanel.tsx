import {useEffect,useRef,useState,type FormEvent} from 'react';
import {command,desktopAvailable,type HistorySource} from '../lib/desktop';
import type {LiveMessage} from './LiveChat';
import {CaptureChangeHistory} from './CaptureEdits';

type Capture = {id:string;source_label:string;started_at:string;rows:number;pages:number;total_rows:number;total_pages:number;
  can_resume:boolean;complete_selected_sources:boolean;historical_complete:false;query:{from_timestamp:number;until_timestamp:number}};
type Page = {revision:number;rows:{username:string;message:LiveMessage}[];next_page:number|null};
type List<T> = {data:T[];next_cursor:number|null};
type CaptureSource = HistorySource & {label:string};
type Patch = {text:string|null;timestamp:number;message_type:string};
type Change = {id:string;before:Patch;after:Patch;state:string};
type Report = {counted_rows:number;readable_text_rows:number;sent:number;received:number;unknown_sender:number;active_days:number};
const formats = [['json','JSON'],['txt','TXT'],['html','HTML'],['csv','CSV'],['jsonl','JSONL'],['md','Markdown'],['sql','SQL'],['xlsx','Excel'],['zip','离线 ZIP（文字与清单）']] as const;
const seconds = (value:string) => value ? Math.floor(new Date(value).getTime()/1000) : NaN;
const displayTime = (value:number) => new Date(value*1000).toLocaleString();

function VisibleEdit({accountId,capture,index,row,revision,message,onChanged}:{accountId:string;capture:string;index:number;row:number;revision:number;message:LiveMessage;onChanged:()=>void}){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[change,setChange]=useState<Change|null>(null);
  const [body,setBody]=useState(message.text??''),[timestamp,setTimestamp]=useState(String(message.timestamp)),[kind,setKind]=useState(message.message_type);
  useEffect(()=>{setBody(message.text??'');setTimestamp(String(message.timestamp));setKind(message.message_type);setChange(null);},[revision,message]);
  async function preview(operation:'edit'|'original'){
    setBusy(true);setError('');
    try{
      setChange(await command<Change>(operation==='edit'?'capture_edit_preview':'capture_original_preview',{
        accountId,id:capture,index,row,revision,patch:{text:body,timestamp:Number(timestamp),message_type:kind}}));
    }catch(error){setError(String(error));}finally{setBusy(false);}
  }
  async function apply(action:'apply'|'cancel'){
    if(!change)return;
    setBusy(true);setError('');
    try{
      await command('capture_edit_apply',{accountId,id:change.id,action});setChange(null);
      if(action==='apply')onChanged();
    }catch(error){setError(String(error));}finally{setBusy(false);}
  }
  return <details className="local-tools" onToggle={e=>setOpen(e.currentTarget.open)}><summary>本机副本编辑</summary>{open&&<>
    {change?<><dl><div><dt>修改前</dt><dd className="message-body">{change.before.text??'无正文'} · {displayTime(change.before.timestamp)} · 类型 {change.before.message_type}</dd></div><div><dt>修改后</dt><dd className="message-body">{change.after.text??'无正文'} · {displayTime(change.after.timestamp)} · 类型 {change.after.message_type}</dd></div></dl>
      <div className="actions"><button className="button primary" disabled={busy} onClick={()=>void apply('apply')}>确认修改本机副本</button><button className="button" disabled={busy} onClick={()=>void apply('cancel')}>取消预览</button></div></>:<>
      <label>可见文字<textarea value={body} maxLength={16384} disabled={busy} onChange={e=>setBody(e.target.value)}/></label>
      <label>时间（Unix 秒）<input value={timestamp} inputMode="numeric" disabled={busy} onChange={e=>setTimestamp(e.target.value)}/></label>
      <label>消息类型<input value={kind} inputMode="numeric" disabled={busy} onChange={e=>setKind(e.target.value)}/></label>
      <div className="actions"><button className="button" disabled={busy||!/^\d+$/.test(timestamp)||!/^[-]?\d+$/.test(kind)} onClick={()=>void preview('edit')}>预览修改</button>
      {['edited_local','deleted_local'].includes(message.content_status)&&<button className="button" disabled={busy} onClick={()=>void preview('original')}>预览恢复原文</button>}</div>
    </>}{error&&<p role="alert" className="error-notice">{error}</p>}
  </>}</details>;
}

export function MacCapturePanel({accountId}:{accountId:string}){
  const [sources,setSources]=useState<CaptureSource[]>([]),[source,setSource]=useState(''),[sourcesNext,setSourcesNext]=useState<number|null>(null);
  const [items,setItems]=useState<Capture[]>([]),[next,setNext]=useState<number|null>(null),[active,setActive]=useState<Capture|null>(null);
  const [page,setPage]=useState<Page|null>(null),[index,setIndex]=useState(0),[from,setFrom]=useState(''),[until,setUntil]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[saved,setSaved]=useState('');
  const [running,setRunning]=useState(false),[format,setFormat]=useState('json'),[report,setReport]=useState<Report|null>(null);
  const mounted=useRef(true),request=useRef<string|null>(null),continuing=useRef(false);
  useEffect(()=>{
    mounted.current=true;
    if(desktopAvailable)void Promise.all([
      command<List<CaptureSource>>('capture_sources',{accountId,before:null}),command<List<Capture>>('capture_list',{accountId,before:null})
    ]).then(([local,archives])=>{
      if(!mounted.current)return;
      setSources(local.data);setSourcesNext(local.next_cursor);setItems(archives.data);setNext(archives.next_cursor);
    }).catch(error=>{if(mounted.current)setError(String(error));});
    return()=>{mounted.current=false;continuing.current=false;const id=request.current;if(id)void command('cancel_browse',{requestId:id}).catch(()=>{});};
  },[accountId]);
  function pause(){
    continuing.current=false;
    if(request.current)void command('cancel_browse',{requestId:request.current}).catch(error=>{if(mounted.current)setError(String(error));});
  }
  async function more(kind:'sources'|'captures'){
    setBusy(true);setError('');
    try{
      if(kind==='sources'){
        const result=await command<List<CaptureSource>>('capture_sources',{accountId,before:sourcesNext});
        if(mounted.current){setSources(old=>[...old,...result.data.filter(row=>!old.some(item=>item.id===row.id))]);setSourcesNext(result.next_cursor);}
      }else{
        const result=await command<List<Capture>>('capture_list',{accountId,before:next});
        if(mounted.current){setItems(old=>[...old,...result.data.filter(row=>!old.some(item=>item.id===row.id))]);setNext(result.next_cursor);}
      }
    }catch(error){if(mounted.current)setError(String(error));}finally{if(mounted.current)setBusy(false);}
  }
  function select(capture:Capture){
    setActive(capture);setItems(old=>[capture,...old.filter(item=>item.id!==capture.id)]);
  }
  async function run(existing?:Capture){
    if(continuing.current)return;
    continuing.current=true;setBusy(true);setRunning(true);setError('');setNotice('');setSaved('');setReport(null);setPage(null);
    try{
      const requestId=crypto.randomUUID();request.current=requestId;
      let capture=existing??await command<Capture>('capture_start',{accountId,sourceId:source,from:seconds(from),until:seconds(until),requestId});
      if(!mounted.current)return;select(capture);
      while(continuing.current&&capture.can_resume&&mounted.current){
        request.current=crypto.randomUUID();
        capture=await command<Capture>('capture_step',{accountId,id:capture.id,requestId:request.current});
        if(mounted.current)select(capture);
      }
      if(mounted.current&&capture.complete_selected_sources)setNotice('所选本机范围已保存。');
    }catch(error){if(mounted.current&&continuing.current)setError(String(error));}
    finally{continuing.current=false;request.current=null;if(mounted.current){setBusy(false);setRunning(false);}}
  }
  async function read(capture:Capture,n:number){
    setBusy(true);setError('');
    try{
      const result=await command<Page>('capture_page',{accountId,id:capture.id,index:n});
      if(mounted.current){if(active?.id!==capture.id){setReport(null);setSaved('');}setActive(capture);setPage(result);setIndex(n);}
    }catch(error){if(mounted.current)setError(String(error));}finally{if(mounted.current)setBusy(false);}
  }
  async function output(mode:'file'|'report'){
    if(!active||request.current)return;
    const requestId=crypto.randomUUID();request.current=requestId;setBusy(true);setError('');setNotice('');setSaved('');
    try{
      if(mode==='report'){
        const result=await command<Report>('capture_report',{accountId,id:active.id,requestId,filter:{deduplicate:true}});
        if(mounted.current)setReport(result);
      }else{
        const path=await command<string|null>('choose_directory_export_path',{format,suggestedName:`WeAL-归档-${Date.now()}.${format}`});
        if(!path||!mounted.current)return;
        const result=await command<{rows:number;saved_path?:string}>(format==='zip'?'capture_bundle_export':'capture_export',{
          accountId,id:active.id,requestId,path,format,options:{filter:{}},conflictPolicy:'keep_both'});
        if(mounted.current){setSaved(result.saved_path??path);setNotice(`已导出 ${result.rows} 条归档记录。`);}
      }
    }catch(error){if(mounted.current)setError(String(error));}
    finally{request.current=null;if(mounted.current)setBusy(false);}
  }
  function create(event:FormEvent){event.preventDefault();void run();}
  return <section className="local-tools"><h3>本机固定范围归档</h3><p>归档使用已保存的 WeAL 记录或离线 SQLite 快照。时间范围包含开始时间，截止时间不包含在内。</p>
    <form onSubmit={create} className="history-query"><label>资料来源<select required value={source} disabled={busy} onChange={e=>setSource(e.target.value)}><option value="">请选择已保存的资料</option>
      {sources.map(item=><option key={item.id} value={item.id}>{item.label??item.schema} · {item.message_count} 条</option>)}</select></label>
      {sourcesNext!==null&&<button className="button" type="button" disabled={busy} onClick={()=>void more('sources')}>更多来源</button>}
      <label>开始时间<input type="datetime-local" required value={from} disabled={busy} onChange={e=>setFrom(e.target.value)}/></label>
      <label>结束时间<input type="datetime-local" required value={until} disabled={busy} onChange={e=>setUntil(e.target.value)}/></label>
      <button className="button primary" disabled={!desktopAvailable||busy||!source||!(seconds(from)<seconds(until))}>创建固定范围归档</button></form>
    {running&&<button className="button" onClick={pause}>暂停并保留进度</button>}
    {active&&<p role="status">{active.source_label} · 已保存 {active.rows}/{active.total_rows} 条，{active.pages}/{active.total_pages} 页</p>}
    <ul>{items.map(item=><li key={item.id}><span>{item.source_label} · {displayTime(item.query.from_timestamp)} 至 {displayTime(item.query.until_timestamp)} · {item.rows} 条</span>{' '}
      {item.can_resume&&<button className="button" disabled={busy} onClick={()=>void run(item)}>继续保存</button>}{' '}
      <button className="button" disabled={busy||!item.pages} onClick={()=>void read(item,0)}>查看记录</button></li>)}</ul>
    {next!==null&&<button className="button" disabled={busy} onClick={()=>void more('captures')}>更多归档</button>}
    {active&&page&&<>
      <div className="actions"><button className="button" disabled={busy||index===0} onClick={()=>void read(active,index-1)}>上一页</button><span>第 {index+1} 页</span><button className="button" disabled={busy||page.next_page===null} onClick={()=>{if(page.next_page!==null)void read(active,page.next_page);}}>下一页</button></div>
      <ol>{page.rows.map(({username,message},row)=><li key={`${index}:${row}`}><strong>{username}</strong>{' '}<time>{displayTime(message.timestamp)}</time>
        {message.content_status==='edited_local'&&<span className="state-tag">本机已修改</span>}{message.content_status==='deleted_local'&&<span className="state-tag">本机已删除</span>}
        <p className="message-body">{message.text??`类型 ${message.message_type} · 无可见正文`}</p>
        <VisibleEdit accountId={accountId} capture={active.id} index={index} row={row} revision={page.revision} message={message} onChanged={()=>void read(active,index)}/></li>)}</ol>
      <div className="actions"><label>导出格式<select value={format} disabled={busy} onChange={e=>setFormat(e.target.value)}>{formats.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <button className="button" disabled={busy} onClick={()=>void output('file')}>选择位置并导出</button>
        <button className="button" disabled={busy} onClick={()=>void output('report')}>统计已保存记录</button>
        {saved&&<button className="button" onClick={()=>void command('show_directory_export',{path:saved}).catch(error=>setError(String(error)))}>定位导出文件</button>}
      </div>
      {report&&<p>共 {report.counted_rows} 条，可见正文 {report.readable_text_rows} 条。发出 {report.sent} 条，收到 {report.received} 条，未知方向 {report.unknown_sender} 条。活跃 {report.active_days} 天。</p>}
    </>}
    <CaptureChangeHistory accountId={accountId}/>
    <p className="field">离线 ZIP 包含文字和清单。下方跨电脑资料备份用于独立资料条目，归档请在这里导出。</p>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="error-notice">{error}</p>}
  </section>;
}
