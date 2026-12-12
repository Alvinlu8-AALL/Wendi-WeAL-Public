const localeNames={'zh-CN':'简体中文','zh-TW':'繁體中文','en-US':'English (US)','en-GB':'English (UK)','ja-JP':'日本語','ko-KR':'한국어'};
const strings={};
const rows=`
interfaceMode|界面模式|介面模式|Interface mode|表示モード|화면 모드
modeSimple|简洁模式|簡潔模式|Simple|シンプル|간단 모드
modeProfessional|专业模式|專業模式|Professional|詳細|전문 모드
pairWendi|生成温迪连接授权|產生溫迪連線授權|Create Wendi connection|温迪の接続権限を作成|Wendi 연결 권한 만들기
pairScope|自动使用温迪名称及当前微信的收发权限；可用时包含聊天名称。回复名单仍在温迪管理。|自動使用溫迪名稱及目前微信的收發權限；可用時包含聊天名稱。回覆名單仍在溫迪管理。|Uses Wendi and current-account messaging permissions, plus chat names when available. Reply lists stay in Wendi.|現在のアカウントの送受信権限と利用可能なチャット名を使います。返信対象は温迪で管理します。|현재 계정의 송수신 권한과 가능한 채팅 이름을 사용합니다. 응답 목록은 Wendi에서 관리합니다.
pairSteps|点击后会复制完整连接配置。在温迪「首次设置」点「从剪贴板连接 WeAL」。|點擊後會複製完整連線設定。在溫迪首次設定按「從剪貼簿連線 WeAL」。|Creates and copies the connection. In Wendi setup, choose Connect WeAL from clipboard.|作成後に設定をコピーします。温迪の初期設定でクリップボードから接続してください。|연결 설정을 복사합니다. Wendi 초기 설정에서 클립보드로 WeAL 연결을 누르세요.
pairCopied|已生成并复制温迪连接授权。到温迪「首次设置」点「从剪贴板连接 WeAL」。|已產生並複製溫迪連線授權。到首次設定從剪貼簿連線。|Wendi connection copied. Open Wendi setup and connect from the clipboard.|接続設定をコピーしました。温迪の初期設定で接続してください。|연결 설정을 복사했습니다. Wendi 초기 설정에서 연결하세요.
pairNeedsWechat|请先在微信连接页完成账号连接。|請先在微信連線頁完成帳號連線。|Connect your WeChat account first.|先に WeChat アカウントを接続してください。|먼저 위챗 계정을 연결하세요.
pairNeedsSend|微信后台文字发送尚未就绪。请先完成账号连接并启用后台收发。|微信背景文字傳送尚未就緒。請先完成帳號連線。|Background text sending is not ready. Connect and enable messaging first.|バックグラウンド送信が準備できていません。|백그라운드 문자 전송이 준비되지 않았습니다.
pairNeedsApi|本机服务尚未启动。请先在微信连接页启动服务。|本機服務尚未啟動。請先啟動服務。|Start the local service first.|ローカルサービスを開始してください。|로컬 서비스를 먼저 시작하세요.
pairClipboardFailed|无法复制连接配置。此次新授权已撤销，请重试。|無法複製連線設定，新授權已撤銷。|Could not copy the connection. The new grant was revoked. Retry.|コピーできなかったため、新しい権限を取り消しました。|연결을 복사할 수 없어 새 권한을 철회했습니다.
customBot|自定义 Bot 授权|自訂 Bot 授權|Custom Bot authorization|カスタム Bot 権限|사용자 지정 Bot 권한
pairBackendConsent|确认后连接此账号的后台收发接口，并记住连接。温迪仍需自己的 Bot 授权和聊天名单。|確認後連線帳號的背景收發介面並記住連線。溫迪仍需獨立 Bot 授權及聊天名單。|Connect this account’s background messaging interface and remember it. Wendi still needs Bot authorization and its own chat rules.|このアカウントの送受信接続を記憶します。温迪には別途 Bot 権限と対象チャット設定が必要です。|계정의 백그라운드 송수신 연결을 기억합니다. Wendi에는 Bot 권한과 채팅 규칙이 별도로 필요합니다.
macLocalApi|服务只在本机运行。当前可签发服务状态授权；微信收发授权需要已连接的账号。|服務只在本機執行。可簽發服務狀態授權；微信收發授權需要已連接的帳號。|The service runs on this Mac. You can grant service status access. Messaging access needs a connected account.|この Mac 上のサービスに状態確認の権限を発行できます。送受信には接続済みのアカウントが必要です。|이 Mac의 서비스 상태 접근을 허용할 수 있습니다. 메시지 권한에는 연결된 계정이 필요합니다.
apiPreferencesRead|上次的端口设置无法读取。请检查端口，再点启动以保存设置。|無法讀取上次的連接埠設定。請確認連接埠後點啟動以儲存。|The previous port settings could not be read. Check the port and start the service to save it.|前回のポート設定を読み込めません。ポートを確認し、サービスを開始して保存してください。|이전 포트 설정을 읽을 수 없습니다. 포트를 확인한 후 서비스를 시작하여 저장하세요.
apiPreferencesWrite|无法保存本机服务设置。请检查磁盘空间及 WeAL 数据目录的写入权限，再试一次。|無法儲存本機服務設定。請檢查磁碟空間和 WeAL 資料目錄的寫入權限後再試。|Cannot save local service settings. Check free disk space and write access to the WeAL data directory, then retry.|ローカルサービスの設定を保存できません。空き容量と WeAL データフォルダの書き込み権限を確認してください。|로컬 서비스 설정을 저장할 수 없습니다. 디스크 공간과 WeAL 데이터 폴더의 쓰기 권한을 확인하고 다시 시도하세요.
apiStartFailed|本机服务启动失败。请检查数据目录和端口设置，再点启动。|本機服務啟動失敗。請檢查資料目錄和連接埠後再啟動。|The local service could not start. Check the data directory and port, then start it again.|ローカルサービスを開始できません。データフォルダとポートを確認し、再度開始してください。|로컬 서비스를 시작할 수 없습니다. 데이터 폴더와 포트를 확인한 후 다시 시작하세요.
disableApiRestore|关闭下次自动启动|關閉下次自動啟動|Disable automatic startup|次回の自動開始をオフ|다음 자동 시작 끄기
portBusy|该端口已被占用。请在微信连接页更换本机端口后再次启动。|此連接埠已被使用。請更換本機連接埠，再次啟動。|This port is in use. Choose a different port on the connection page and start again.|ポートは使用中です。接続画面で別のポートを選んでください。|사용 중인 포트입니다. 연결 화면에서 다른 포트를 선택하세요.
apiAlreadyRunning|请先停止本机服务，再更换端口。|請先停止本機服務，再更換連接埠。|Stop the local service before changing its port.|ポートを変更するには、先にローカルサービスを停止してください。|포트를 변경하기 전에 로컬 서비스를 중지하세요.
invalidPort|请输入 1024 到 65535 之间的整数端口。|請輸入 1024 到 65535 之間的整數連接埠。|Enter a port between 1024 and 65535.|1024 から 65535 までのポート番号を入力してください。|1024에서 65535 사이의 포트를 입력하세요.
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
recoveredSent|已发送|已傳送|Sent|送信済み|보낸 메시지
capturedTextRestored|恢复 · 已接收文字|復原 · 已接收文字|Restored · Previously received text|復元 · 受信済みテキスト|복구 · 이미 받은 텍스트
recoveredReceived|补收 · 已接收|補收 · 已接收|Recovered · Received|復元 · 受信済み|복구 · 받은 메시지
recentNative|最多显示最近 100 条消息。断线期间的记录可能不完整。|最多顯示最近 100 則訊息。斷線期間的記錄可能不完整。|Shows up to 100 recent messages. Messages missed while disconnected may be absent.|最新のメッセージを最大100件表示します。切断中のメッセージは含まれない場合があります。|최근 메시지를 최대 100개 표시합니다. 연결이 끊긴 동안의 메시지는 누락될 수 있습니다.
mediaMessage|媒体消息|媒體訊息|Media message|メディアメッセージ|미디어 메시지
outbox|发送回执|傳送回執|Delivery status|送信状況|전송 상태
capabilities|接口能力|介面能力|Capabilities|機能一覧|기능 목록
diagnostics|运行诊断|執行診斷|Diagnostics|診断|진단
refresh|刷新|重新整理|Refresh|更新|새로 고침
receiptNote|入队不代表已送达；这里显示后台实际记录的状态。|排入佇列不代表已送達；此處顯示後台實際記錄的狀態。|Queued does not mean delivered. These are the backend's recorded states.|キューへの追加は配信完了ではありません。記録された状態を表示します。|대기열 등록은 전달 완료가 아닙니다. 백엔드에 기록된 상태를 표시합니다.
receiptCheck|查询回执|查詢回執|Check receipt|受領状況を確認|수신 확인 조회
receiptNeedsAccount|连接并确认账号后可查看发送回执。|連線並確認帳號後可查看傳送回執。|Connect and confirm the account to view delivery status.|アカウントに接続して確認すると、送信状況を表示できます。|계정을 연결하고 확인하면 전송 상태를 볼 수 있습니다.
capabilityNote|原生后台提供的能力清单。连接、账号权限和微信版本仍会影响可用性。|原生後台提供的能力清單。連線、帳號權限和微信版本仍會影響可用性。|Capabilities exposed by the native service. Availability depends on connection, permissions and WeChat version.|ネイティブサービスの機能一覧です。接続・権限・WeChat のバージョンにより利用可否が変わります。|네이티브 서비스의 기능 목록입니다. 연결, 권한 및 위챗 버전에 따라 사용 가능 여부가 달라집니다.
macCapabilityNote|根据本机服务和已确认的消息连接显示当前能力。实际收发结果请查看消息和回执。|依本機服務和已確認的訊息連線顯示目前能力。實際收發結果請查看訊息和回執。|Availability reflects the local service and the confirmed messaging connection. Check messages and delivery status for actual results.|ローカルサービスと確認済みのメッセージ接続に応じて機能を表示します。実際の送受信結果はメッセージと送信状況で確認できます。|로컬 서비스와 확인된 메시지 연결을 기준으로 기능을 표시합니다. 실제 송수신 결과는 메시지와 전송 상태에서 확인하세요.
capabilityReady|已就绪|已就緒|Ready|利用可能|사용 가능
capabilityUnavailable|当前不可用|目前無法使用|Unavailable|利用不可|사용할 수 없음
macCapability_localApi|本机 Bot 接口|本機 Bot 介面|Local Bot API|ローカル Bot API|로컬 봇 API
macCapability_receive|接收消息|接收訊息|Receive messages|メッセージの受信|메시지 수신
macCapability_chatNames|读取所选聊天名称|讀取所選對話名稱|Read selected chat names|選択したチャット名を読み取る|선택한 채팅 이름 읽기
macCapability_readMedia|读取已授权的来信附件|讀取已授權的來信附件|Read authorized incoming attachments|許可された受信添付ファイルの読み取り|허용된 수신 첨부파일 읽기
macCapability_sendText|发送文字|傳送文字|Send text|テキストの送信|텍스트 보내기
macCapability_sendQuote|发送引用回复|傳送引用回覆|Send quote replies|引用返信の送信|인용 답장 보내기
macCapability_sendImage|发送图片|傳送圖片|Send images|画像の送信|이미지 보내기
macCapability_sendEmoticon|发送表情|傳送表情|Send stickers|スタンプの送信|스티커 보내기
macCapability_receipts|查询发送回执|查詢傳送回執|Check send receipts|送信状況の照会|전송 상태 조회
macCapability_speech|本机语音转写|本機語音轉寫|Local transcription|ローカル文字起こし|로컬 음성 인식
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
send_local_accepted|本机已受理，结果待确认|本機已受理，結果待確認|Accepted locally, unconfirmed|端末で受付済み・結果未確認|로컬 수락, 결과 미확인
send_native_queued|原生已入队，结果待确认|原生已排入佇列，結果待確認|Queued by the client, unconfirmed|クライアントのキューに追加済み・結果未確認|클라이언트 대기열에 등록됨, 결과 미확인
send_native_failed|客户端发送任务失败，送达未确认|客戶端傳送工作失敗，送達未確認|Client send task failed, delivery unconfirmed|クライアントの送信処理に失敗・配信未確認|클라이언트 전송 작업 실패, 전달 여부 미확인
send_native_confirmed|原生已确认|原生已確認|Native confirmed|ネイティブ確認済み|네이티브 확인됨
send_recipient_confirmed|收件人已确认|收件者已確認|Recipient confirmed|受信者確認済み|수신자 확인됨
send_rejected|已拒绝|已拒絕|Rejected|拒否|거부됨
send_cancelled|已取消|已取消|Cancelled|キャンセル済み|취소됨
send_expired|已过期|已到期|Expired|期限切れ|만료됨
botAccess|账号权限|帳號權限|Account permissions|アカウント権限|계정 권한
statusOnly|仅服务状态|僅服務狀態|Service information only|サービス情報のみ|서비스 정보만
chatRead|读取当前账号来信|讀取目前帳號來訊|Read incoming messages for this account|このアカウントの受信を許可|이 계정의 수신 메시지 읽기
chatReply|读取来信并发送回复|讀取來訊並傳送回覆|Read messages and send replies|メッセージの受信と返信|메시지 읽기 및 답장 전송
chatReadDirectory|读取来信和本机通讯录（含分类）|讀取來訊和本機通訊錄（含分類）|Read incoming messages and the local contact directory with categories|受信メッセージとローカル連絡先の分類付き読み取り|수신 메시지와 분류를 포함한 로컬 연락처 읽기
chatReplyDirectory|读取来信和本机通讯录（含分类），并发送回复|讀取來訊和本機通訊錄（含分類），並傳送回覆|Read incoming messages and the local contact directory with categories, and send replies|受信メッセージとローカル連絡先の分類付き読み取りと返信|수신 메시지와 분류를 포함한 로컬 연락처 읽기 및 답장 전송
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
Object.assign(strings,{
  "navWorkspace": {
    "zh-CN": "工作空间",
    "zh-TW": "工作空間",
    "en-US": "Workspace",
    "en-GB": "Workspace",
    "ja-JP": "ワークスペース",
    "ko-KR": "작업 공간"
  },
  "navMessages": {
    "zh-CN": "消息与资料",
    "zh-TW": "訊息與資料",
    "en-US": "Messages & library",
    "en-GB": "Messages & library",
    "ja-JP": "メッセージと資料",
    "ko-KR": "메시지와 자료"
  },
  "navSystem": {
    "zh-CN": "运行与设置",
    "zh-TW": "執行與設定",
    "en-US": "System & settings",
    "en-GB": "System & settings",
    "ja-JP": "動作と設定",
    "ko-KR": "실행 및 설정"
  },
  "navSections": {
    "zh-CN": "功能分类",
    "zh-TW": "功能分類",
    "en-US": "Navigation groups",
    "en-GB": "Navigation groups",
    "ja-JP": "機能の分類",
    "ko-KR": "기능 분류"
  },
  "receivedListUnavailable": {
    "zh-CN": "暂时无法读取消息，请稍后刷新。",
    "zh-TW": "暫時無法讀取訊息，請稍後重新整理。",
    "en-US": "Messages are temporarily unavailable. Try refreshing in a moment.",
    "en-GB": "Messages are temporarily unavailable. Try refreshing in a moment.",
    "ja-JP": "メッセージを取得できません。しばらくしてから更新してください。",
    "ko-KR": "메시지를 불러올 수 없습니다. 잠시 후 새로고침하세요."
  },
  "receiptListUnavailable": {
    "zh-CN": "暂时无法读取发送回执，请稍后刷新。",
    "zh-TW": "暫時無法讀取傳送回執，請稍後重新整理。",
    "en-US": "Delivery receipts are temporarily unavailable. Try refreshing in a moment.",
    "en-GB": "Delivery receipts are temporarily unavailable. Try refreshing in a moment.",
    "ja-JP": "送信結果を取得できません。しばらくしてから更新してください。",
    "ko-KR": "전송 결과를 불러올 수 없습니다. 잠시 후 새로고침하세요."
  },
  "receivedSender": {
    "zh-CN": "发言人",
    "zh-TW": "發言人",
    "en-US": "Sender",
    "en-GB": "Sender",
    "ja-JP": "送信者",
    "ko-KR": "보낸 사람"
  },
  "receivedFile": {
    "zh-CN": "附件",
    "zh-TW": "附件",
    "en-US": "Attachment",
    "en-GB": "Attachment",
    "ja-JP": "添付ファイル",
    "ko-KR": "첨부 파일"
  },
  "management": {
    "zh-CN": "管理工具",
    "zh-TW": "管理工具",
    "en-US": "Management",
    "en-GB": "Management",
    "ja-JP": "管理ツール",
    "ko-KR": "관리 도구"
  }
});
