const macLabels={
 'zh-CN':['本机个人微信','检测本机微信','正在检测','尚未检测','未找到微信','微信已安装，尚未运行','已识别正在运行的微信','检测失败','后台收发通道尚未适配','辅助功能权限','已授权','未授权','打开辅助功能设置','复制检测摘要','只检查版本和界面控件类型。检测不会读聊天正文、切换窗口或发送消息。','窗口数','已检查控件'],
 'zh-TW':['本機微信','偵測本機微信','正在偵測','尚未偵測','找不到微信','微信已安裝，尚未執行','微信執行中','偵測失敗','背景收發通道尚未適配','輔助使用權限','已授權','未授權','開啟輔助使用設定','複製偵測摘要','只檢查版本和介面控制項類型。偵測不會讀取聊天內文、切換視窗或傳送訊息。','視窗數','已檢查控制項'],
 'en-US':['Local WeChat','Inspect local WeChat','Checking','Not checked','WeChat not found','WeChat installed but closed','WeChat running','Check failed','Background messaging is not available yet','Accessibility permission','Granted','Not granted','Open Accessibility settings','Copy inspection summary','Checks the version and control types. Chat text is never read and no window is activated or message sent.','Windows','Controls inspected'],
 'ja-JP':['この Mac の WeChat','WeChat を確認','確認中','未確認','WeChat が見つかりません','インストール済み・未起動','WeChat 起動中','確認に失敗','バックグラウンド送受信は未対応','アクセシビリティ権限','許可済み','未許可','アクセシビリティ設定','確認結果をコピー','バージョンと画面要素の種類を確認します。本文の取得、ウィンドウの切り替え、送信は行いません。','ウィンドウ数','確認した要素'],
 'ko-KR':['이 Mac의 위챗','위챗 확인','확인 중','미확인','위챗을 찾지 못함','설치됨 · 실행 안 됨','위챗 실행 중','확인 실패','백그라운드 송수신은 아직 지원되지 않습니다','손쉬운 사용 권한','허용됨','허용되지 않음','손쉬운 사용 설정 열기','검사 요약 복사','버전과 UI 요소 유형만 확인합니다. 대화 내용을 읽거나 창을 전환하거나 메시지를 보내지 않습니다.','창 수','검사한 요소']
};
const eventLabels={
 'zh-CN':['微信界面通知','观察界面变化','停止观察','已收到界面通知','条','微信没有接受通知订阅，请检查辅助功能授权和微信运行状态。','这项观察只统计系统界面变化，消息收发仍需微信通道。','请重新解压与你的芯片匹配的完整程序包。'],
 'zh-TW':['微信介面通知','觀察介面變更','停止觀察','已收到介面通知','則','請確認輔助使用權限及微信狀態，再重新訂閱。','此項觀察僅統計介面變更，訊息收發仍需微信通道。','請重新解壓縮符合晶片的完整程式包。'],
 'en-US':['WeChat interface events','Observe interface changes','Stop observing','Interface events received','','Check Accessibility permission and that WeChat is running, then try again.','Counts system interface changes. Messaging still requires a WeChat channel.','Extract a fresh copy of the complete package for your processor.'],
 'ja-JP':['WeChat の画面通知','画面変更を監視','監視を停止','受け取った画面通知','件','アクセシビリティ権限と WeChat の起動状態を確認してください。','画面変更のみを集計します。メッセージの送受信には別途 WeChat 接続が必要です。','チップに合う完全なパッケージを再度展開してください。'],
 'ko-KR':['위챗 화면 알림','화면 변경 관찰','관찰 중지','받은 화면 알림','건','손쉬운 사용 권한과 위챗 실행 상태를 확인하세요.','시스템 화면 변경 횟수만 집계합니다. 메시지 송수신에는 위챗 채널이 필요합니다.','기기에 맞는 전체 패키지를 다시 압축 해제하세요.']
};
const windowLabels={
 'zh-CN':['微信未提供可检查的窗口。打开微信主窗口，再点「检测本机微信」。','macOS 未能查询到微信窗口。打开微信主窗口后重试。','已检查的窗口中没有找到可写的输入控件。'],
 'zh-TW':['微信未提供可檢查的視窗。開啟微信主視窗後再次偵測。','macOS 無法取得微信視窗。開啟微信主視窗後重試。','已檢查的視窗中未找到可寫入的輸入控制項。'],
 'en-US':['WeChat exposed no windows to inspect. Open its main window, then inspect again.','macOS could not query WeChat windows. Open its main window and try again.','No writable input was found in the inspected windows.'],
 'ja-JP':['確認できる WeChat ウィンドウがありません。メインウィンドウを開いて再度確認してください。','macOS で WeChat ウィンドウを取得できませんでした。メインウィンドウを開いて再試行してください。','確認したウィンドウに書き込み可能な入力欄はありませんでした。'],
 'ko-KR':['위챗에서 검사할 수 있는 창을 제공하지 않았습니다. 기본 창을 열고 다시 검사하세요.','macOS가 위챗 창을 확인하지 못했습니다. 기본 창을 열고 다시 시도하세요.','검사한 창에서 값을 쓸 수 있는 입력란을 찾지 못했습니다.']
};
function macLocalView(s){
 const l=macLabels[prefs.locale]||macLabels['en-US'];
 const d=s.diagnosis||{}, checked=s.phase==='checked';
 const client=s.localClient||(checked?d:null);
 const state=activeOperation==='macInspect'?2:!client?(s.phase==='failed'?7:3):client.running?6:client.installed?5:4;
 const version=client?.version ? ' · '+esc(client.version)+(client.build?' ('+esc(client.build)+')':'') : '';
 const btn=(i,op)=>'<button class="button secondary" data-act="'+op+'" '+(busy?'disabled':'')+'>'+l[i]+'</button>';
 const ev=eventLabels[prefs.locale]||eventLabels['en-US'], feed=s.interfaceEvents;
 let details=s.accessModuleError?'<p>'+ev[7]+'</p>':'';

 if(checked&&client?.running&&d.running){details='<p>'+l[9]+' · '+l[d.access?10:11]+'</p>';
   if(d.access){
     const windows=windowLabels[prefs.locale]||windowLabels['en-US'];
     details+='<p>'+l[15]+' '+Number(d.windows)+' · '+l[16]+' '+Number(d.visited)+'</p>';
     if(d.windowEnumeration==='empty')details+='<p>'+windows[0]+'</p>';
     else if(d.windowEnumeration==='unavailable')details+='<p>'+windows[1]+'</p>';
     else if(d.windows>0&&d.writableInputs===0&&!d.limited)details+='<p>'+windows[2]+'</p>';
   }else details+=btn(12,'macAccess');
 }
 if(feed&&checked&&client?.running&&d.running&&d.access){
  const action=feed.active?'macStopEvents':'macStartEvents';
  details+='<h3>'+ev[0]+'</h3><p>'+ev[6]+'</p><button class="button secondary" data-act="'+action+'">'+ev[feed.active?2:1]+'</button>';
  if(feed.active)details+='<p>'+ev[3]+' '+Number(feed.changes)+' '+ev[4]+'</p>';
  if(s.eventDenied)details+='<p>'+ev[5]+'</p>';
 }
 return '<section class="service-banner"><div class="service-copy"><h2>'+l[0]+'</h2><strong class="service-state"><i></i>'+l[state]+version+'</strong></div></section><section class="panel"><h2>'+(s.messageBridge?.personalBundled?l[1]:l[8])+'</h2><p>'+l[14]+'</p>'+details+'<div class="actions">'+btn(1,'macInspect')+(checked?btn(13,'macCopy'):'')+'</div></section>';
}

const nativeLabels={
 'zh-CN':['微信版本识别','检查微信版本','正在读取程序版本','只分析微信程序文件，不读取账号或聊天。用于区分同一版本号下的不同构建及芯片。','无法读取版本信息。请确认微信已完整安装，再重新检查。','复制版本摘要','已识别程序版本；后台收发适配仍未完成。','构建','芯片'],
 'zh-TW':['微信版本識別','檢查微信版本','正在讀取程式版本','僅分析微信程式檔案，不讀取帳號或聊天。可區分相同版本號的不同建置與晶片。','無法讀取版本資訊，請確認微信已完整安裝後重試。','複製版本摘要','已識別程式版本；背景收發適配仍未完成。','建置','晶片'],
 'en-US':['WeChat version identification','Inspect WeChat version','Reading program version','Analyzes only WeChat program files, without accessing accounts or chats. Distinguishes builds and processors within the same version.','Cannot read version information. Check that WeChat is fully installed, then retry.','Copy version summary','Program version identified; background messaging is not implemented yet.','Build','Processor'],
 'ja-JP':['WeChat バージョン対応','バージョンを確認','バージョン情報を取得中','WeChat のプログラムファイルのみを解析します。アカウントやチャットは読みません。同じバージョンのビルドとチップを区別します。','WeChat のインストールを確認して再試行してください。','バージョン情報をコピー','バージョンを識別しました。バックグラウンド送受信は未対応です。','ビルド','チップ'],
 'ko-KR':['위챗 버전 호환성','버전 호환성 확인','버전 정보를 읽는 중','위챗 프로그램 파일만 분석하며 계정이나 대화는 읽지 않습니다. 같은 버전의 빌드와 칩을 구분합니다.','위챗이 완전히 설치되었는지 확인하고 다시 시도하세요.','버전 요약 복사','프로그램 버전을 확인했습니다. 백그라운드 송수신은 아직 미구현입니다.','빌드','칩']
};
const scriptingLabels = {
 'zh-CN':['查询微信公开命令','授权并查询命令','复制命令目录','只向运行中的微信请求自动化命令目录。','正在查询','macOS 需要你允许 WeAL 向微信查询命令目录。','macOS 已拒绝自动化权限。','请先打开微信。','无法确定唯一的官方微信进程。','微信进程已变化，请重新查询。','该客户端没有响应动态命令目录请求。','命令目录查询超时。','无法解析此次命令目录回复。','命令数','部分定义引用了外部文件。'],
 'zh-TW':['查詢微信公開命令','授權並查詢命令','複製命令目錄','只向執行中的微信要求自動化命令目錄。','正在查詢','macOS 需要你允許 WeAL 向微信查詢命令目錄。','macOS 已拒絕自動化權限。','請先開啟微信。','無法確定唯一的官方微信程序。','微信程序已變更，請重新查詢。','此版本沒有回應動態命令目錄要求。','查詢逾時。','無法解析這次的命令目錄。','命令數','部分定義參照外部檔案。'],
 'en-US':['Read WeChat commands','Allow and read commands','Copy command dictionary','Requests the automation command dictionary from running WeChat.','Reading commands','macOS needs permission for WeAL to query WeChat.','macOS denied Automation access.','Open WeChat first.','Could not identify one official WeChat process.','The WeChat process changed. Try again.','This client did not handle the dynamic dictionary request.','The dictionary request timed out.','Could not read this command dictionary.','Commands','Some definitions refer to external files.'],
 'ja-JP':['WeChat の公開コマンドを取得','許可して取得','コマンド辞書をコピー','起動中の WeChat に自動操作用のコマンド辞書を要求します。','取得中','WeAL から WeChat への問い合わせには macOS の許可が必要です。','macOS が自動操作を拒否しました。','WeChat を起動してください。','公式 WeChat のプロセスを一つに特定できません。','WeChat のプロセスが変わりました。再度取得してください。','このクライアントは動的辞書の要求に応答しませんでした。','要求がタイムアウトしました。','このコマンド辞書を読み込めません。','コマンド数','一部の定義が外部ファイルを参照しています。'],
 'ko-KR':['위챗 공개 명령 조회','허용 후 명령 조회','명령 사전 복사','실행 중인 위챗에 자동화 명령 사전을 요청합니다.','조회 중','WeAL이 위챗에 요청하려면 macOS 권한이 필요합니다.','macOS가 자동화를 거부했습니다.','먼저 위챗을 여세요.','공식 위챗 프로세스를 하나로 특정할 수 없습니다.','위챗 프로세스가 바뀌었습니다. 다시 조회하세요.','이 클라이언트가 동적 사전 요청을 처리하지 않았습니다.','요청 시간이 초과되었습니다.','이 명령 사전을 읽을 수 없습니다.','명령 수','일부 정의는 외부 파일을 참조합니다.']
};
function macScriptingView(report) {
 if (!report?.available) return '';
 const l = scriptingLabels[prefs.locale] || scriptingLabels['en-US'];
 const status = {checking:4,consent_required:5,denied:6,not_running:7,ambiguous:8,unverified:8,
  target_changed:9,no_dynamic_dictionary:10,timeout:11,invalid_dictionary:12,too_large:12,query_failed:12};
 const consent = report.state === 'consent_required';
 const button = (label,op) => '<button class="button secondary" data-act="'+op+'" '+(busy || report.state==='checking'?'disabled':'')+'>'+l[label]+'</button>';
 let result = report.state ? '<p role="status">'+l[status[report.state] ?? 12]+'</p>' : '';
 if (report.state === 'received') result = '<p role="status">'+l[13]+' · '+Number(report.count)+
  (report.includes?' · '+l[14]:'')+'</p>'+button(2,'macScriptingCopy');
 return '<p>'+l[3]+'</p>'+button(consent?1:0,consent?'macScriptingAllow':'macScriptingRead')+result;
}
function macNativeView(s){
 const l=nativeLabels[prefs.locale]||nativeLabels['en-US'], data=s.nativeImage, inspecting=activeOperation==='macNativeInspect';
 const action='<button class="button secondary" data-act="macNativeInspect" '+(busy?'disabled':'')+'>'+l[1]+'</button>';
 let result=inspecting?'<p role="status">'+l[2]+'</p>':'';
 if(!inspecting && data?.ok) result='<p>'+esc(data.release||data.version)+' · '+l[7]+' '+esc(data.build)+' · '+l[8]+' '+esc((data.architectures||[]).join(' / '))+'</p>'+(s.messageBridge?.personalBundled?'':'<p>'+l[6]+'</p>')+'<button class="button secondary" data-act="macNativeCopy">'+l[5]+'</button>';
 else if(!inspecting && data) result='<p role="status">'+l[4]+'</p>';
 return '<section class="panel"><h2>'+l[0]+'</h2><p>'+l[3]+'</p>'+action+result+macScriptingView(s.scripting)+'</section>';
}

// Optional, user-initiated check of one selection. The renderer never receives its identifiers or text.
const selectionLabels = {
 'zh-CN':['核对选中消息的编号','输入一条已有短消息的完整原文','准备核对','取消核对','两分钟内，在约定的微信聊天里选中整条原文，按 ⌘⌥⇧K。只核对这一次，不发送消息。','正在核对选区','需要在系统辅助功能设置中允许 WeAL。','请让官方微信保持在前台。','未找到整条选中、可确认只读的消息行。','选区发生了变化，请重新选中。','核对已过期。','快捷键已被占用。','请输入 1 至 80 个字符的单行原文。','文字控件','所在行','十进制编号，来源待验证','其他标识','未提供','核对不可用'],
 'zh-TW':['核對所選訊息的編號','輸入一則既有短訊息的完整原文','準備核對','取消核對','兩分鐘內在約定的微信聊天中選取整則原文，按 ⌘⌥⇧K。只核對一次，不傳送訊息。','正在核對選取範圍','請在系統輔助使用設定中允許 WeAL。','請讓官方微信保持在前景。','找不到整則選取且可確認唯讀的訊息列。','選取範圍已變更，請重新選取。','核對已逾時。','快速鍵已被使用。','請輸入 1 到 80 個字元的單行原文。','文字元件','所在列','十進位編號，來源待驗證','其他識別碼','未提供','無法核對'],
 'en-US':['Check a selected message ID','Enter the exact text of an existing short message','Prepare check','Cancel check','Within two minutes, select the entire message in the agreed WeChat conversation and press ⌘⌥⇧K. This checks once and sends no message.','Checking selection','Allow WeAL in macOS Accessibility settings.','Keep official WeChat in front.','Could not confirm a fully selected, read-only message row.','The selection changed. Select it again.','The check expired.','The shortcut is in use.','Enter a single line of 1 to 80 characters.','Text element','Containing row','Decimal ID, source unverified','Other identifier','Unavailable','Check unavailable'],
 'ja-JP':['選択したメッセージの ID を確認','既存の短いメッセージの全文を入力','確認を準備','取り消す','2 分以内に指定した WeChat の会話で全文を選択し、⌘⌥⇧K を押してください。確認は 1 回のみで、メッセージは送信しません。','選択範囲を確認中','システムのアクセシビリティ設定で WeAL を許可してください。','公式 WeChat を最前面にしてください。','全文が選択された読み取り専用のメッセージ行を確認できません。','選択範囲が変わりました。選択し直してください。','確認時間が終了しました。','ショートカットは使用中です。','1～80 文字を 1 行で入力してください。','テキスト要素','含まれる行','数値 ID、出所未確認','その他の識別子','取得できません','確認できません'],
 'ko-KR':['선택한 메시지 ID 확인','기존 짧은 메시지의 원문을 입력하세요','확인 준비','확인 취소','2분 이내에 지정한 위챗 대화에서 원문 전체를 선택한 뒤 ⌘⌥⇧K를 누르세요. 한 번만 확인하며 메시지는 보내지 않습니다.','선택 내용 확인 중','macOS 손쉬운 사용 설정에서 WeAL을 허용하세요.','공식 위챗을 전면에 두세요.','전체가 선택된 읽기 전용 메시지 행을 확인할 수 없습니다.','선택 내용이 바뀌었습니다. 다시 선택하세요.','확인 시간이 지났습니다.','단축키가 사용 중입니다.','한 줄에 1~80자를 입력하세요.','텍스트 요소','포함된 행','십진수 ID, 출처 미확인','기타 식별자','제공되지 않음','확인할 수 없음']
};
let selectionOpen = false;
document.addEventListener('toggle', event => {
 if(event.target.id==='selectionPanel' && event.target.isConnected)selectionOpen=event.target.open;
}, true);
function macSelectionView(s) {
 const l=selectionLabels[prefs.locale]||selectionLabels['en-US'], report=s.selection||{}, state=report.state||'idle';
 const waiting=state==='armed'||state==='checking';
 const stateLabel={armed:4,checking:5,access_not_granted:6,official_wechat_not_in_front:7,no_owned_focus:8,
  no_owned_message_row:8,marker_not_isolated_in_read_only_row:8,selection_changed:9,expired:10,
  shortcut_unavailable:11,invalid_text:12,unavailable:18};
 const shape=value=>l[value==='decimal_unverified'?15:value==='non_decimal'?16:17];
 const status=state==='selected_marker_checked'?l[13]+' · '+shape(report.text_element)+' / '+l[14]+' · '+shape(report.containing_row):
  state==='idle'?'':l[stateLabel[state]??18];
 const field='<label>'+l[1]+'<input id="selectionText" maxlength="80" autocomplete="off" spellcheck="false"></label>';
 const button='<button class="button secondary" data-act="'+(waiting?'macSelectionCancel':'macSelectionArm')+'" '+(busy?'disabled':'')+'>'+l[waiting?3:2]+'</button>';
 return '<details class="panel" id="selectionPanel" '+(selectionOpen||waiting?'open':'')+'><summary>'+l[0]+'</summary>'+
  (waiting?'':field)+button+(status?'<p role="status">'+status+'</p>':'')+'</details>';
}
