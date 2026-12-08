const localeNames={'zh-CN':'简体中文','zh-TW':'繁體中文','en-US':'English (US)','en-GB':'English (UK)','ja-JP':'日本語','ko-KR':'한국어'};
const strings={};
const rows=`
navWorkspace|工作空间|工作空間|Workspace|ワークスペース|작업 공간
navMessages|消息与资料|訊息與資料|Messages & library|メッセージと資料|메시지와 자료
navSystem|运行与设置|執行與設定|System & settings|動作と設定|실행 및 설정
navSections|功能分类|功能分類|Navigation groups|機能の分類|기능 분류
connectingWechat|正在连接微信…|正在連接微信…|Connecting to WeChat…|WeChatに接続中…|WeChat에 연결 중…
wechatConnected|微信已连接|微信已連接|Connected to WeChat|WeChatに接続しました|WeChat에 연결됨
wechatConnectFailed|无法连接到微信|無法連接到微信|Unable to connect to WeChat|WeChatに接続できません|WeChat에 연결할 수 없습니다
revokedGrant|已撤销|已撤銷|Revoked|取り消し済み|철회됨
stateUnavailable|暂时无法读取状态|暫時無法讀取狀態|Status unavailable|状態を取得できません|상태를 확인할 수 없습니다
locked|应用已锁定|應用程式已鎖定|Application locked|アプリがロックされています|앱이 잠겼습니다
unlock|解锁|解鎖|Unlock|ロック解除|잠금 해제
send_awaiting_approval|等待审批|等待審批|Awaiting approval|承認待ち|승인 대기
send_server_accepted|服务端已接受|伺服器已接受|Server accepted|サーバー受付済み|서버 수락됨
send_canceled|已取消|已取消|Canceled|キャンセル済み|취소됨
nativeConnected|微信通道已连接|微信通道已連線|WeChat connected|WeChat 接続済み|위챗 연결됨
nativeDisconnected|微信通道未连接|微信通道未連線|WeChat disconnected|WeChat 未接続|위챗 연결 안 됨
connectNative|连接当前微信|連線目前微信|Connect WeChat|現在の WeChat に接続|현재 위챗 연결
disconnectNative|断开微信|中斷微信|Disconnect WeChat|WeChat を切断|위챗 연결 해제
wechatClient|微信客户端|微信用戶端|WeChat client|WeChat クライアント|위챗 클라이언트
apiPort|本机服务端口|本機服務連接埠|Local service port|ローカルサービスポート|로컬 서비스 포트
apiNote|先连接微信，再启动服务、签发 Bot 配置。修改端口前请停止服务。|先連線微信，再啟動服務、簽發 Bot 設定。修改連接埠前請停止服務。|Connect WeChat, start the service, then authorize your Bot. Stop the service before changing its port.|WeChat に接続し、サービスを開始して Bot を認証します。ポート変更前に停止してください。|위챗 연결 후 서비스를 시작하고 Bot을 인증하세요. 포트 변경 전에 서비스를 중지하세요.
receivedListUnavailable|暂时无法读取消息，请稍后刷新。|暫時無法讀取訊息，請稍後重新整理。|Messages are temporarily unavailable. Try refreshing in a moment.|メッセージを取得できません。しばらくしてから更新してください。|메시지를 불러올 수 없습니다. 잠시 후 새로고침하세요.
receiptListUnavailable|暂时无法读取发送回执，请稍后刷新。|暫時無法讀取傳送回執，請稍後重新整理。|Delivery receipts are temporarily unavailable. Try refreshing in a moment.|送信結果を取得できません。しばらくしてから更新してください。|전송 결과를 불러올 수 없습니다. 잠시 후 새로고침하세요.
recentNative|最近 100 条实际接收到的消息；断线期间的消息不保证补齐。|最近 100 則實際接收到的訊息；斷線期間的訊息不保證補齊。|Latest 100 received messages. Messages missed while disconnected may be absent.|実際に受信した最新100件です。切断中のメッセージは含まれない場合があります。|실제로 수신한 최근 100개 메시지입니다. 연결 해제 중 메시지는 누락될 수 있습니다.
receivedSender|发言人|發言人|Sender|送信者|보낸 사람
receivedFile|附件|附件|Attachment|添付ファイル|첨부 파일
mediaMessage|媒体消息|媒體訊息|Media message|メディアメッセージ|미디어 메시지
outbox|发送回执|傳送回執|Delivery status|送信状況|전송 상태
capabilities|接口能力|介面能力|Capabilities|機能一覧|기능 목록
diagnostics|运行诊断|執行診斷|Diagnostics|診断|진단
refresh|刷新|重新整理|Refresh|更新|새로 고침
receiptNote|入队不代表已送达；这里显示后台实际记录的状态。|排入佇列不代表已送達；此處顯示後台實際記錄的狀態。|Queued does not mean delivered. These are the backend's recorded states.|キューへの追加は配信完了ではありません。記録された状態を表示します。|대기열 등록은 전달 완료가 아닙니다. 백엔드에 기록된 상태를 표시합니다.
capabilityNote|原生后台提供的能力清单。连接、账号权限和微信版本仍会影响可用性。|原生後台提供的能力清單。連線、帳號權限和微信版本仍會影響可用性。|Capabilities exposed by the native service. Availability depends on connection, permissions and WeChat version.|ネイティブサービスの機能一覧です。接続・権限・WeChat のバージョンにより利用可否が変わります。|네이티브 서비스의 기능 목록입니다. 연결, 권한 및 위챗 버전에 따라 사용 가능 여부가 달라집니다.
diagnosticNote|读取本机诊断报告，不包含密钥或聊天正文。|讀取本機診斷報告，不含金鑰或聊天本文。|Read the local diagnostic report without keys or message bodies.|キーやメッセージ本文を含まないローカル診断レポートを取得します。|키와 메시지 본문을 제외한 로컬 진단 보고서를 읽습니다.
event_connect|已连接微信|已連線微信|WeChat connected|WeChat 接続済み|위챗 연결됨
event_disconnect|已断开微信|已中斷微信|WeChat disconnected|WeChat 切断済み|위챗 연결 해제됨
CHOOSE_CLIENT|检测到多个微信，请先选择客户端|偵測到多個微信，請先選擇用戶端|Select one of the detected WeChat clients|検出された WeChat を選択してください|감지된 위챗 클라이언트를 선택하세요
WECHAT_NOT_RUNNING|未找到运行中的微信，请先登录|未找到執行中的微信，請先登入|Open WeChat and sign in first|先に WeChat を起動してログインしてください|위챗을 열고 먼저 로그인하세요
CHOOSE_PROCESS|检测到多个登录进程，请保留需要连接的微信|偵測到多個登入程序，請保留需要連線的微信|Multiple login processes found; keep the intended WeChat open|複数のログインプロセスがあります。接続する WeChat を残してください|여러 로그인 프로세스가 있습니다. 연결할 위챗만 유지하세요
CORE_START_TIMEOUT|后台启动超时，请重试|後台啟動逾時，請重試|Service startup timed out. Retry.|バックエンド起動がタイムアウトしました|서비스 시작 시간이 초과되었습니다. 다시 시도하세요
CORE_EXITED|后台已退出，请刷新状态|後台已結束，請重新整理|Service exited. Refresh its status.|バックエンドが終了しました。更新してください|서비스가 종료되었습니다. 상태를 새로 고침하세요
PORT_UNAVAILABLE|端口被占用，请选择其他端口|連接埠被佔用，請選擇其他連接埠|Port is in use. Choose another.|ポートが使用中です。別のポートを選択してください|포트가 사용 중입니다. 다른 포트를 선택하세요
send_draft|待审批|待審批|Draft|承認待ち|승인 대기
send_approved|已批准|已核准|Approved|承認済み|승인됨
send_submitting|提交中|提交中|Submitting|送信処理中|제출 중
send_queued|已入队|已排入佇列|Queued|キュー待機|대기 중
send_unknown|结果待确认|結果待確認|Unconfirmed|結果未確認|결과 미확인
send_native_confirmed|原生已确认|原生已確認|Native confirmed|ネイティブ確認済み|네이티브 확인됨
send_recipient_confirmed|收件人已确认|收件者已確認|Recipient confirmed|受信者確認済み|수신자 확인됨
send_rejected|已拒绝|已拒絕|Rejected|拒否|거부됨
send_cancelled|已取消|已取消|Cancelled|キャンセル済み|취소됨
send_expired|已过期|已到期|Expired|期限切れ|만료됨
botAccess|账号权限|帳號權限|Account permissions|アカウント権限|계정 권한
statusOnly|仅服务状态|僅服務狀態|Service information only|サービス情報のみ|서비스 정보만
chatRead|读取当前账号来信|讀取目前帳號來訊|Read incoming messages for this account|このアカウントの受信を許可|이 계정의 수신 메시지 읽기
chatReply|读取来信并发送回复|讀取來訊並傳送回覆|Read messages and send replies|メッセージの受信と返信|메시지 읽기 및 답장 전송
detectWechat|检测本机微信|偵測本機微信|Detect WeChat|WeChat を検出|위챗 감지
clientFound|已检测到运行中的微信|已偵測到執行中的微信|WeChat process detected|実行中の WeChat を検出|실행 중인 위챗 감지됨
clientAbsent|当前会话未检测到微信进程|目前工作階段未偵測到微信程序|No WeChat process in this session|このセッションで WeChat が見つかりません|현재 세션에 위챗 프로세스 없음
speech|离线语音转写|離線語音轉寫|Offline transcription|オフライン文字起こし|오프라인 음성 인식
wavFormat|请选择 16 kHz、16 位 PCM WAV，最大 20 MiB。|請選擇 16 kHz、16 位 PCM WAV，最大 20 MiB。|Choose a 16 kHz, 16-bit PCM WAV up to 20 MiB.|16 kHz・16 ビット PCM WAV（最大 20 MiB）を選択してください。|16 kHz, 16비트 PCM WAV 파일을 선택하세요. 최대 20 MiB입니다.
asrChoose|选择音频并转写|選擇音訊並轉寫|Choose audio and transcribe|音声を選んで文字起こし|음성 선택 및 변환
asrWait|等待本机转写|等待本機轉寫|Waiting for local transcription|ローカル処理を待機中|로컬 처리 대기 중
asrEmpty|没有识别到文字|沒有辨識到文字|No text recognized|文字を認識できませんでした|인식된 텍스트가 없습니다
asrMissing|缺少本机引擎或模型|缺少本機引擎或模型|Local engine or model missing|エンジンまたはモデルがありません|로컬 엔진 또는 모델이 없습니다
noActivity|暂无活动记录|尚無活動紀錄|No activity yet|アクティビティはまだありません|아직 활동 기록이 없습니다
localFiles|离线文件归档|離線檔案封存|Offline file archive|オフラインファイル保管庫|오프라인 파일 보관함
localImport|导入 WeAL JSON|匯入 WeAL JSON|Import WeAL JSON|WeAL JSON を取り込む|WeAL JSON 가져오기
service|本机 Bot 服务|本機 Bot 服務|Local Bot service|ローカル Bot サービス|로컬 Bot 서비스
running|服务运行中|服務運作中|Service running|サービス稼働中|서비스 실행 중
startup|启动服务|啟動服務|Start service|サービスを開始|서비스 시작
shutdown|停止服务|停止服務|Stop service|サービスを停止|서비스 중지
nativeMissing|个人微信收发通道尚未接入|個人微信收發通道尚未接入|Personal WeChat transport is unavailable|個人用 WeChat 接続は未対応です|개인 위챗 채널 미연결
botName|Bot 名称|Bot 名稱|Bot name|Bot 名|Bot 이름
scope|可读取服务状态、活动事件、接口说明和语音引擎状态|可讀取服務狀態、活動事件、介面說明和語音引擎狀態|Read service status, events, API contract and speech engine status|サービス状態、イベント、API 仕様、音声エンジン状態の読み取り|서비스 상태, 이벤트, API 명세 및 음성 엔진 상태 읽기
issue|签发并复制连接配置|簽發並複製連線設定|Issue and copy configuration|接続設定を発行してコピー|연결 설정 발급 및 복사
copied|配置已复制到剪贴板|設定已複製到剪貼簿|Configuration copied|設定をコピーしました|설정 복사 완료
event_start|服务已启动|服務已啟動|Service started|サービス開始|서비스 시작됨
event_stop|服务已停止|服務已停止|Service stopped|サービス停止|서비스 중지됨
event_grant|已签发 Bot 授权|已簽發 Bot 授權|Bot access issued|Bot 認証を発行|Bot 권한 발급됨
event_revoke|已撤销 Bot 授权|已撤銷 Bot 授權|Bot access revoked|Bot 認証を取り消し|Bot 권한 취소됨
event_import|归档已导入|封存已匯入|Archive imported|インポート完了|보관함 가져옴
liveFind|搜索归档|搜尋封存|Search archive|アーカイブを検索|보관함 검색
liveExport|导出 JSON|匯出 JSON|Export JSON|JSON を書き出す|JSON 내보내기
liveError|操作未能确认|操作未能確認|Operation could not be confirmed|操作を確認できませんでした|작업을 확인하지 못했습니다
overview|工作台|工作臺|Overview|ダッシュボード|대시보드
connection|微信连接|微信連線|WeChat connection|WeChat 接続|위챗 연결
bots|Bot 授权|Bot 授權|Bot authorization|Bot の認証|봇 권한
messages|消息归档|訊息封存|Message archive|メッセージ保管庫|메시지 보관함
appearance|外观设置|外觀設定|Appearance|外観設定|화면 설정
hero|微信通道|微信通道|WeChat channel|WeChat チャネル|위챗 채널
offline|未连接|未連線|Disconnected|未接続|연결 안 됨
events|最近活动|近期活動|Recent activity|最近のアクティビティ|최근 활동
revoke|撤销授权|撤銷授權|Revoke authorization|認証を解除|권한 해제
theme|明暗模式|明暗模式|Color mode|表示モード|화면 모드
light|浅色|淺色|Light|ライト|라이트
dark|深色|深色|Dark|ダーク|다크
scenery|背景风格|背景風格|Background|背景スタイル|배경 스타일
wind|风之纹|風之紋|Wind tracery|風の紋様|바람 무늬
city|风城远景|風城遠景|City panorama|風の街の遠景|바람 도시 전경
plain|素色|素色|Plain|無地|단색
motion|界面动效|介面動效|Interface animations|画面のアニメーション|화면 애니메이션
decor|显示背景装饰|顯示背景裝飾|Show background artwork|背景装飾を表示|배경 장식 표시
language|界面语言|介面語言|Display language|表示言語|표시 언어
failed|设置保存失败，请重试|設定儲存失敗，請重試|Could not save settings. Try again.|設定を保存できませんでした。もう一度お試しください。|설정을 저장하지 못했습니다. 다시 시도하세요.

archiveUnavailable|本地旧归档暂不可用，微信通道独立工作|本機舊歸檔暫不可用，微信通道獨立運作|Local legacy archive unavailable; the WeChat channel is independent|旧ローカル履歴は利用できません。WeChat接続は独立しています|이전 로컬 기록을 사용할 수 없습니다. 위챗 연결은 독립적입니다
adapterReady|已有适配，连接时核验|已有適配，連線時核驗|Adapter available; verified on connection|対応あり・接続時に検証|어댑터 있음 · 연결 시 검증
adapterPending|尚无此版本适配|尚無此版本適配|No adapter for this version|このバージョンは未対応|이 버전의 어댑터 없음
clientRunning|运行中|執行中|Running|実行中|실행 중
autoConnectOn|自动连接已开启：检测当前微信，适配通过后连接|自動連線已開啟：偵測目前微信，適配通過後連線|Automatic connection enabled for compatible clients|対応するWeChatに自動接続します|지원되는 위챗에 자동 연결합니다
autoConnectOff|自动连接已关闭|自動連線已關閉|Automatic connection disabled|自動接続はオフです|자동 연결 꺼짐
enableAutoConnect|开启自动连接|開啟自動連線|Enable automatic connection|自動接続を有効にする|자동 연결 켜기
disableAutoConnect|关闭自动连接|關閉自動連線|Disable automatic connection|自動接続を無効にする|자동 연결 끄기
`;
for(const line of rows.trim().split(/\r?\n/).filter(line=>line.trim())){
 const [key,cn,tw,en,ja,ko]=line.split('|');
 strings[key]={'zh-CN':cn,'zh-TW':tw,'en-US':en,'en-GB':en.replace(/uthoriz/g,'uthoris').replace(/Color/g,'Colour'),'ja-JP':ja,'ko-KR':ko};
}

strings.management={"zh-CN":"管理工具","zh-TW":"管理工具","en-US":"Management","en-GB":"Management","ja-JP":"管理ツール","ko-KR":"관리 도구"};
