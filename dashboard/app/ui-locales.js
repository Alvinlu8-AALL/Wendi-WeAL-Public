/* Offline interface copy only. Never translate personality prompts or chat content. */
(()=>{
const rows=`
从剪贴板连接 WeAL|從剪貼簿連線 WeAL|Connect WeAL from clipboard|クリップボードから WeAL に接続|클립보드에서 WeAL 연결
在 WeAL 连接并确认自己的微信账号，再导入收发授权。监听好友、群聊和回复规则统一在温迪设置。|在 WeAL 連線並確認微信帳號，再匯入收發授權。監聽與回覆規則統一在溫迪設定。|Connect and confirm your WeChat account in WeAL, then import its messaging authorization. Manage chats and reply rules in Wendi.|WeAL で WeChat に接続して送受信権限を読み込みます。対象チャットと返信ルールは温迪で設定します。|WeAL에서 위챗을 연결하고 송수신 권한을 가져오세요. 채팅과 응답 규칙은 Wendi에서 설정하세요.
在 WeAL 完成微信连接，并在 Bot 授权中创建温迪的收发授权。|在 WeAL 完成微信連線，並建立溫迪的收發授權。|Connect WeChat in WeAL and create messaging authorization for Wendi.|WeAL で WeChat に接続し、温迪の送受信権限を作成してください。|WeAL에서 위챗을 연결하고 Wendi용 송수신 권한을 만드세요.
导入已有的本机连接|匯入現有的本機連線|Import an existing local connection|既存のローカル接続を読み込む|기존 로컬 연결 가져오기
这版 WeAL 可以检测本机微信。原好友和群聊的后台收发尚未接通。|此版 WeAL 可偵測本機微信。好友與群組的背景收發尚未開通。|WeAL can detect WeChat on this Mac. Background messaging in existing chats and groups is currently unavailable.|この Mac の WeChat を検出できます。既存の友人やグループとのバックグラウンド送受信は未対応です。|이 Mac에서 위챗을 감지할 수 있습니다. 기존 친구 및 그룹 채팅의 백그라운드 송수신은 아직 지원되지 않습니다.
打开 WeAL 的「微信连接」，即可查看微信版本和运行状态。|開啟 WeAL 的「微信連線」，即可查看微信版本和執行狀態。|Open WeChat connection in WeAL to see the installed version and whether WeChat is running.|WeAL の WeChat 接続でバージョンと起動状態を確認できます。|WeAL의 위챗 연결에서 버전과 실행 상태를 확인할 수 있습니다.
配置模型后即可与温迪试聊。|設定模型後即可與溫迪試聊。|Connect a model to chat with Wendi.|モデルを設定すると温迪と会話できます。|모델을 연결하면 온디와 대화할 수 있습니다.
在聊天测试页选择模型服务，填写自己的 API Key，保存连接后即可读取模型并试聊。|在聊天測試頁選擇服務、輸入自己的 API Key 並儲存，即可取得模型並試聊。|Choose a provider in Chat playground, enter your API key and save the connection. Then load the models and start chatting.|チャットテストでサービスを選び、ご自分の API キーを入力して接続を保存してください。その後、モデルを読み込んで会話できます。|채팅 테스트에서 서비스를 선택하고 API 키를 입력한 후 연결을 저장하세요. 모델 목록을 불러온 뒤 대화를 시작할 수 있습니다.
使用 OFM 时，请先安装并打开 OFM，再选择本机服务。|使用 OFM 時，請先安裝並開啟 OFM，再選擇本機服務。|To use OFM, install and open it first, then select the local service.|OFM を利用する場合は、先にインストールして起動してからローカルサービスを選択してください。|OFM을 사용하려면 먼저 설치하고 실행한 뒤 로컬 서비스를 선택하세요.
2. 本机微信|2. 本機微信|2. WeChat on this Mac|2. この Mac の WeChat|2. 이 Mac의 위챗
3. 设置人格|3. 設定人格|3. Set up a persona|3. 人格を設定|3. 페르소나 설정
默认人格为温迪。你可以编辑温迪，也可以创建自己的角色。|預設人格為溫迪。你可以編輯溫迪，也可以建立自己的角色。|Wendi is the default persona. Edit Wendi or create a character of your own.|初期の人格は温迪です。設定を編集したり、自分のキャラクターを作成したりできます。|기본 페르소나는 온디입니다. 온디를 편집하거나 자신만의 캐릭터를 만들 수 있습니다.
收起侧边栏|收起側邊欄|Hide sidebar|サイドバーを閉じる|사이드바 접기
展开侧边栏|展開側邊欄|Show sidebar|サイドバーを開く|사이드바 펼치기
主导航|主導覽|Main navigation|メインナビゲーション|기본 탐색
人格与回复|人格與回覆|Personas & replies|人格と返信|페르소나 및 답장
记忆与素材|記憶與素材|Memory & resources|記憶と素材|기억 및 자료
运行与设置|執行與設定|Logs & settings|ログと設定|로그 및 설정
运行日志|運行日誌|Runtime logs|実行ログ|실행 로그
日志来源|日誌來源|Log source|ログの種類|로그 유형
微信监听|微信監聽|WeChat listener|WeChat 受信|WeChat 수신
模型请求|模型請求|Model requests|モデルリクエスト|모델 요청
每五秒刷新，最多显示最近两百条|每五秒重新整理，最多顯示最近兩百筆|Updates every 5 seconds · latest 200 entries|5秒ごとに更新・直近200件まで表示|5초마다 갱신 · 최근 200건
部分记录无法读取|部分記錄無法讀取|Some records could not be read|一部のログを読み込めません|일부 기록을 읽을 수 없습니다
暂无运行记录|暫無運行記錄|No runtime entries yet|実行ログはまだありません|아직 실행 기록이 없습니다
日志读取失败，请刷新重试|日誌讀取失敗，請重新整理|Could not read logs. Refresh to retry.|ログを読み込めません。更新してください|로그를 읽을 수 없습니다. 새로 고쳐 주세요
空闲|閒置|Idle|待機中|대기 중
通道可用|通道可用|Channel available|チャネル利用可能|채널 사용 가능
检查通道|檢查通道|Checking channel|チャネル確認中|채널 확인 중
连接中|連線中|Connecting|接続中|연결 중
监听中|監聽中|Listening|受信中|수신 중
重新连接|重新連線|Reconnecting|再接続中|다시 연결 중
已暂停|已暫停|Paused|一時停止|일시 중지
停止中|停止中|Stopping|停止中|중지 중
等待清理|等待清理|Cleanup pending|後処理待ち|정리 대기
已发送测试消息|已傳送測試訊息|Test message sent|テスト送信済み|테스트 메시지 전송됨
正在发送|正在傳送|Sending|送信中|전송 중
正在生成回复|正在產生回覆|Generating reply|返信生成中|답변 생성 중
请求成功|請求成功|Request succeeded|リクエスト成功|요청 성공
请求失败|請求失敗|Request failed|リクエスト失敗|요청 실패
模型用量|模型用量|Model usage|モデル使用量|모델 사용량
提交中|提交中|Submitting|送信処理中|제출 중
尚未提交|尚未提交|Not submitted|未送信|미제출
结果未知|結果未知|Outcome unknown|結果不明|결과 미확인
已入队，等待确认|已排入佇列，等待確認|Queued, awaiting confirmation|キュー内、確認待ち|대기열 등록, 확인 대기
微信已确认发送|微信已確認傳送|Send confirmed by WeChat|WeChat 送信確認済み|WeChat 전송 확인
外观设置|外觀設定|Appearance|外観設定|화면 설정
工作空间|工作空間|Workspace|ワークスペース|작업 공간
我的工作空间|我的工作空間|My workspace|マイワークスペース|내 작업 공간
工作台|工作台|Dashboard|ダッシュボード|대시보드
角色与人设|角色與人設|Characters & personas|キャラクターと設定|캐릭터와 페르소나
回复规则|回覆規則|Reply rules|返信ルール|답장 규칙
聊天测试|聊天測試|Chat playground|チャットテスト|채팅 테스트
微信接入|微信連線|WeChat connection|WeChat 接続|WeChat 연결
表达调教|表達調整|Style examples|表現の調整|표현 스타일
记忆管理|記憶管理|Memory|記憶管理|기억 관리
公开资料|公開資料|Public sources|公開資料|공개 자료
公开资料库|公開資料庫|Public library|公開資料ライブラリ|공개 자료실
素材库|素材庫|Media library|素材ライブラリ|미디어 라이브러리
QQ音乐|QQ音樂|QQ Music|QQ Music|QQ Music
测试记录|測試記錄|Test history|テスト履歴|테스트 기록
功能检索|功能檢索|Feature finder|機能検索|기능 검색
试一试|試一試|Try it|試す|사용해 보기
管理你的温迪|管理你的溫迪|Manage 温迪|温迪を管理|温迪 관리
打开功能检索 ↗|開啟功能檢索 ↗|Open feature finder ↗|機能検索を開く ↗|기능 검색 열기 ↗
在工作台开启监听，|在工作台開啟監聽，|Start listening from the dashboard.|ダッシュボードで受信を開始。|대시보드에서 수신을 시작하세요.
在功能检索查找设置。|在功能檢索尋找設定。|Find settings in Feature finder.|機能検索から設定を探せます。|기능 검색에서 설정을 찾으세요.
配置自动保存在这台电脑|設定自動儲存在這台電腦|Settings are saved on this PC|設定はこの PC に保存されます|설정은 이 PC에 저장됩니다
导出配置|匯出設定|Export settings|設定をエクスポート|설정 내보내기
关闭|關閉|Close|閉じる|닫기
取消|取消|Cancel|キャンセル|취소
保存|儲存|Save|保存|저장
编辑|編輯|Edit|編集|편집
删除|刪除|Delete|削除|삭제
启用|啟用|Enable|有効にする|활성화
停用|停用|Disable|無効にする|비활성화
新建|新增|New|新規|새로 만들기
刷新|重新整理|Refresh|更新|새로 고침
确定|確定|Confirm|確認|확인
知道了|知道了|Got it|わかりました|확인했어요
清空|清空|Clear|クリア|비우기
搜索|搜尋|Search|検索|검색
返回|返回|Back|戻る|뒤로
已启用|已啟用|Enabled|有効|활성화됨
已停用|已停用|Disabled|無効|비활성화됨
未连接|未連線|Disconnected|未接続|연결 안 됨
已连接|已連線|Connected|接続済み|연결됨
正在读取|正在讀取|Loading|読み込み中|불러오는 중
正在读取…|正在讀取…|Loading…|読み込み中…|불러오는 중…
正在读取本机素材|正在讀取本機素材|Loading local media|ローカル素材を読み込み中|로컬 미디어 불러오는 중
正在读取资料…|正在讀取資料…|Loading sources…|資料を読み込み中…|자료 불러오는 중…
正在读取范例库…|正在讀取範例庫…|Loading style examples…|表現例を読み込み中…|표현 예시 불러오는 중…
名称暂未获取|名稱尚未取得|Name unavailable|名前を取得できません|이름을 가져오지 못함
私聊|私人聊天|Direct chat|個別チャット|개인 채팅
群聊|群組聊天|Group chat|グループチャット|그룹 채팅
好友|好友|Contacts|連絡先|친구
温迪的工作台|溫迪的工作台|温迪 dashboard|温迪のダッシュボード|温迪 대시보드
连接、授权和回复进度，都在这里。|連線、授權與回覆進度，都在這裡。|Connections, access and replies at a glance.|接続、権限、返信の状況をひと目で。|연결, 권한, 답장 현황을 한눈에 확인하세요.
刷新状态|重新整理狀態|Refresh status|状態を更新|상태 새로 고침
温迪正在听消息|溫迪正在接收訊息|温迪 is listening|温迪はメッセージを受信中|温迪가 메시지를 수신 중입니다
温迪已准备好|溫迪已準備好|温迪 is ready|温迪の準備ができました|温迪가 준비되었습니다
正在读取温迪状态|正在讀取溫迪狀態|Checking 温迪 status|温迪の状態を確認中|温迪 상태 확인 중
部分状态读取失败|部分狀態讀取失敗|Some status checks failed|一部の状態を取得できません|일부 상태를 확인하지 못했습니다
微信在线，模型请求遇到问题|微信在線，模型請求遇到問題|WeChat is online; model request failed|WeChat は接続中。モデルへの要求が失敗しました|WeChat은 연결됐지만 모델 요청이 실패했습니다
原生接收已开启，不需要保持微信前台。|原生接收已開啟，不需要保持微信在前景。|Background receiving is on. WeChat can stay in the background.|バックグラウンド受信中。WeChat を前面に出す必要はありません。|백그라운드 수신 중입니다. WeChat을 앞에 둘 필요가 없습니다.
已记住当前小号，可直接开启监听。|已記住目前的小號，可直接開啟監聽。|Your bot account is remembered. Start listening when ready.|ボット用アカウントを記憶しました。すぐに受信を開始できます。|봇 계정이 저장되었습니다. 바로 수신을 시작할 수 있습니다.
开启即确认使用已绑定的小号，将授权聊天及上下文交给当前模型。成功后记住此选择。|開啟即確認使用已綁定的小號，將授權聊天及上下文交給目前模型。成功後記住此選擇。|Starting confirms this bot account may send authorized chats and context to the selected model. This choice is remembered after a successful connection.|開始すると、登録済みアカウントの許可された会話と文脈を選択中のモデルへ送信することに同意します。接続成功後、この選択を保存します。|시작하면 등록된 봇 계정의 허용된 대화와 맥락을 선택한 모델에 보내는 데 동의합니다. 연결 성공 후 선택을 저장합니다.
管理连接与授权|管理連線與授權|Manage connection & access|接続と権限を管理|연결 및 권한 관리
微信已连接|微信已連線|WeChat connected|WeChat 接続済み|WeChat 연결됨
微信连接中|微信連線中|Connecting to WeChat|WeChat に接続中|WeChat 연결 중
读取微信状态…|讀取微信狀態…|Checking WeChat…|WeChat を確認中…|WeChat 확인 중…
微信未开启|微信尚未開啟|WeChat listening is off|WeChat 受信は停止中|WeChat 수신 꺼짐
等待 WeRC 恢复|等待 WeRC 恢復|Waiting for WeRC|WeRC の復旧待ち|WeRC 복구 대기 중
AI 未配置|AI 尚未設定|Model not configured|モデル未設定|모델 미설정
最近请求失败|最近請求失敗|Latest request failed|直近のリクエストが失敗|최근 요청 실패
最近请求成功|最近請求成功|Latest request succeeded|直近のリクエストが成功|최근 요청 성공
已配置 · 待验证|已設定 · 待驗證|Configured · Not verified|設定済み · 未検証|설정됨 · 확인 필요
微信接收|微信接收|WeChat reception|WeChat 受信|WeChat 수신
已开启原生消息通道|已開啟原生訊息通道|Native message channel active|ネイティブ受信が有効|네이티브 메시지 채널 활성
本次打开需要开启连接|本次開啟需要啟動連線|Start the connection for this session|このセッションで接続を開始してください|이번 세션에서 연결을 시작하세요
AI 模型|AI 模型|AI model|AI モデル|AI 모델
尚未选择模型|尚未選擇模型|No model selected|モデル未選択|선택된 모델 없음
本次接收 / 原生确认回复|本次接收 / 原生確認回覆|Received / Confirmed replies|受信数 / 確認済み返信数|수신 / 확인된 답장
模型请求状态|模型請求狀態|Model requests|モデルのリクエスト|모델 요청 상태
尚无与当前连接对应的请求结果。|尚無與目前連線對應的請求結果。|No request results for this connection yet.|この接続のリクエスト結果はまだありません。|현재 연결의 요청 결과가 아직 없습니다.
尚无接口返回的实际用量；不能从字符估算冒称计费token。|尚無介面回傳的實際用量；字元估算不代表計費 token。|Actual usage has not been returned. Character estimates are not billed token counts.|実際の使用量はまだ返されていません。文字数からの推定は課金トークン数ではありません。|실제 사용량이 아직 반환되지 않았습니다. 글자 수 추정치는 청구 토큰 수가 아닙니다.
上游尚未提供缓存命中数据。|上游尚未提供快取命中資料。|Cache usage has not been returned yet.|キャッシュ使用量はまだ取得できません。|캐시 사용량이 아직 반환되지 않았습니다.
查看 AI 设置与试聊 →|查看 AI 設定與試聊 →|Model settings & playground →|モデル設定とテスト →|모델 설정 및 테스트 →
聊天授权|聊天授權|Chat access|チャットの権限|채팅 권한
回复范围|回覆範圍|Reply scope|返信対象|답장 범위
所有聊天（撤销除外）|所有聊天（撤銷除外）|All chats except revoked ones|権限を取り消した会話以外すべて|권한을 취소한 대화를 제외한 모든 채팅
仅授权列表|僅授權清單|Authorized list only|許可リストのみ|허용 목록만
已授权好友 / 群聊|已授權好友 / 群組|Authorized contacts / Groups|許可済みの連絡先 / グループ|허용된 친구 / 그룹
群聊触发|群組觸發|Group triggers|グループでの反応条件|그룹 응답 조건
真正 @、叫已分配的人格名，或本群开启概率接话|確實 @、呼叫已分配的人格名稱，或本群開啟機率接話|A real mention, the assigned persona name, or random replies enabled for this group|実際のメンション、割り当てた人格名、またはこのグループの確率返信|실제 멘션, 지정된 페르소나 이름 또는 해당 그룹의 확률 답장
新聊天先发消息出现在列表，授权后从下一条开始回复。最多五个会话并行，各自单独记忆。|新聊天先發訊息出現在清單，授權後從下一則開始回覆。最多五個會話並行，各自獨立記憶。|New chats appear after a message. Replies start with the next message after authorization. Up to five chats run in parallel, with separate memories.|新しい会話は受信後に一覧へ表示されます。許可後の次のメッセージから返信します。最大 5 会話を並行処理し、記憶は個別です。|새 대화는 메시지 수신 후 목록에 나타납니다. 허용 후 다음 메시지부터 답장합니다. 최대 5개 대화를 별도 기억으로 동시 처리합니다.
添加或撤销聊天权限 →|新增或撤銷聊天權限 →|Manage chat access →|チャット権限の追加・取り消し →|채팅 권한 관리 →
日常管理|日常管理|Everyday controls|日常の管理|일상 관리
修改温迪人设|修改溫迪人設|Edit personas|人格設定を編集|페르소나 편집
查看运行状态|查看執行狀態|View status|動作状況を確認|실행 상태 보기
开启自动回复|開啟自動回覆|Start auto-replies|自動返信を開始|자동 답장 시작
开启监听|開啟監聽|Start listening|受信を開始|수신 시작
正在开启…|正在開啟…|Starting…|開始中…|시작 중…
正在读取连接状态。|正在讀取連線狀態。|Checking connection status.|接続状態を確認中。|연결 상태 확인 중.
回复总开关已暂停。|回覆總開關已暫停。|Replies are paused.|返信は一時停止中です。|답장이 일시 중지되었습니다.
回复总开关未暂停。|回覆總開關尚未暫停。|Replies are enabled.|返信は有効です。|답장이 활성화되어 있습니다.
为你的第一个 AI 好友，留一个位置。|為你的第一個 AI 好友，留一個位置。|A little room for conversation.|会話のための、小さな居場所。|대화를 위한 작은 공간.
选择你喜欢的光与风|選擇你喜歡的光與風|A little light. A little wind.|好きな光と風を選んで|좋아하는 빛과 바람을 골라 보세요
让温迪的工作空间，成为你喜欢的样子。|讓溫迪的工作空間，成為你喜歡的樣子。|Make the 温迪 workspace feel like yours.|温迪のワークスペースを、あなた好みの姿に。|温迪의 작업 공간을 원하는 모습으로 꾸며 보세요.
仅改变界面外观与语言，不改变人格和微信回复语言。|僅變更介面外觀與語言，不變更人格與微信回覆語言。|Appearance and interface language only. Personas and WeChat reply languages stay unchanged.|画面の外観と言語のみ変更します。人格や WeChat の返信言語は変わりません。|화면 외관과 언어만 바뀝니다. 페르소나와 WeChat 답장 언어는 바뀌지 않습니다.
明暗主题|明暗主題|Color theme|カラーテーマ|색상 테마
浅色|淺色|Light|ライト|밝게
深色|深色|Dark|ダーク|어둡게
晨光与青绿|晨光與青綠|Morning light & sage|朝の光と青緑|아침빛과 청록
夜色与微光|夜色與微光|Nightfall & soft light|夜の色と淡い光|밤빛과 은은한 빛
界面语言|介面語言|Interface language|表示言語|화면 언어
选择后立即生效，自动保存到本机。|選擇後立即生效，自動儲存到本機。|Changes apply immediately and are saved on this PC.|変更はすぐに反映され、この PC に保存されます。|변경 사항은 즉시 적용되고 이 PC에 저장됩니다.
背景与纹样|背景與紋樣|Background & motifs|背景と模様|배경과 무늬
风之纹|風之紋|Wind tracery|風の模様|바람 무늬
轻盈线条与罗盘星纹|輕盈線條與羅盤星紋|Flowing lines and compass stars|流れる線と羅針盤の星|흐르는 선과 나침반 별
风城远景|風城遠景|City of wind|風の街の遠景|바람 도시 풍경
城墙、风车与远山|城牆、風車與遠山|City walls, windmills and distant hills|城壁、風車、遠くの山々|성벽, 풍차와 먼 산
纯净底色|純淨底色|Quiet canvas|シンプルな背景|단색 배경
专注文字，隐藏背景装饰|專注文字，隱藏背景裝飾|Focus on content without a backdrop|背景を抑え、内容に集中|배경 장식 없이 내용에 집중
显示背景装饰|顯示背景裝飾|Show background decoration|背景の装飾を表示|배경 장식 표시
风城远景使用你提供的蒙德城截图。|風城遠景使用你提供的蒙德城截圖。|The city backdrop uses your screenshot of Mondstadt.|街の遠景には、お持ちのモンド城のスクリーンショットを使用しています。|도시 배경에는 직접 제공한 몬드성 스크린샷을 사용합니다.
设置已保存|設定已儲存|Settings saved|設定を保存しました|설정 저장됨
正在保存…|正在儲存…|Saving…|保存中…|저장 중…
保存失败，已恢复原设置|儲存失敗，已恢復原設定|Could not save. Previous settings restored.|保存できませんでした。元の設定に戻しました。|저장하지 못했습니다. 이전 설정으로 복원했습니다.
外观设置文件无法读取，当前使用默认外观|無法讀取外觀設定檔，目前使用預設外觀|Appearance settings could not be read. Defaults are shown.|外観設定を読み込めないため、初期設定を表示しています。|화면 설정을 읽을 수 없어 기본 설정을 표시합니다.
人格文本、聊天记录、昵称与原始错误信息保持原文。部分详细说明暂保留简体中文。|人格文字、聊天記錄、暱稱與原始錯誤訊息保持原文。部分詳細說明暫保留簡體中文。|Persona text, chats, names and raw errors keep their original language. Some detailed help remains in Simplified Chinese.|人格の文章、会話、名前、元のエラーは翻訳しません。一部の詳しい説明は簡体字中国語のままです。|페르소나 본문, 대화, 이름, 원본 오류는 번역하지 않습니다. 일부 상세 도움말은 간체 중국어로 유지됩니다.
Bot 名称|Bot 名稱|Persona name|人格の名前|페르소나 이름
角色设定|角色設定|Persona prompt|人格の設定|페르소나 프롬프트
开场白|開場白|Greeting|挨拶|인사말
回复风格|回覆風格|Reply style|返信スタイル|답장 스타일
保存角色设定|儲存角色設定|Save persona|人格を保存|페르소나 저장
创建人格|建立人格|Create persona|人格を作成|페르소나 만들기
新人格|新人格|New persona|新しい人格|새 페르소나
给好友或群聊分配人格 →|為好友或群組分配人格 →|Assign personas to chats →|チャットに人格を割り当てる →|채팅에 페르소나 지정 →
温柔友好|溫柔友善|Warm & friendly|優しく親しみやすく|다정하고 친근하게
简洁直接|簡潔直接|Concise & direct|簡潔でストレート|간결하고 직접적으로
活泼俏皮|活潑俏皮|Lively & playful|明るくおちゃめ|활발하고 장난스럽게
真人感不是演出来的。|真人感不是演出來的。|Let a natural voice emerge.|自然な声で、話そう。|자연스러운 목소리로 이야기해요.
基本信息|基本資訊|Basic information|基本情報|기본 정보
微信效果预览|微信效果預覽|WeChat preview|WeChat プレビュー|WeChat 미리 보기
当前编辑|目前編輯|Editing|編集中|편집 중
人格分配|人格分配|Persona assignments|人格の割り当て|페르소나 지정
新增或编辑人格 →|新增或編輯人格 →|Create or edit personas →|人格を作成・編集 →|페르소나 생성 및 편집 →
连接与回复|連線與回覆|Connection & replies|接続と返信|연결 및 답장
发送回执|傳送回條|Delivery receipts|送信結果|전송 결과
后台连接与媒体能力|背景連線與媒體能力|Background connection & media|バックグラウンド接続とメディア|백그라운드 연결 및 미디어
刷新列表|重新整理清單|Refresh list|一覧を更新|목록 새로 고침
刷新状态与列表|重新整理狀態與清單|Refresh status & list|状態と一覧を更新|상태 및 목록 새로 고침
保存权限|儲存權限|Save access|権限を保存|권한 저장
允许回复|允許回覆|Allow replies|返信を許可|답장 허용
撤销权限|撤銷權限|Revoke access|権限を取り消す|권한 취소
授权|授權|Authorize|許可|허용
备注|備註|Note|メモ|메모
设置备注|設定備註|Edit contact label|表示名を編集|표시 이름 편집
连接当前微信|連線目前微信|Connect to WeChat|現在の WeChat に接続|현재 WeChat에 연결
停止接收|停止接收|Stop listening|受信を停止|수신 중지
暂停接收|暫停接收|Pause listening|受信を一時停止|수신 일시 중지
开启 AI 自动回复|開啟 AI 自動回覆|Start AI auto-replies|AI 自動返信を開始|AI 자동 답장 시작
群聊概率接话|群組機率接話|Random group replies|グループの確率返信|그룹 확률 답장
表达习惯学习|表達習慣學習|Learn expression habits|表現の習慣を学習|표현 습관 학습
从所有授权聊天学习|從所有授權聊天學習|Learn from all authorized chats|許可したすべての会話から学習|허용된 모든 대화에서 학습
本机授权|本機授權|Local authorization|ローカルの認証|로컬 인증
打开官方授权页|開啟官方授權頁|Open official authorization|公式の認証ページを開く|공식 인증 페이지 열기
保存QQ音乐设置|儲存QQ音樂設定|Save QQ Music settings|QQ Music 設定を保存|QQ Music 설정 저장
每次推荐几首|每次推薦幾首|Songs per recommendation|おすすめする曲数|추천할 곡 수
怎么让温迪找歌|如何讓溫迪找歌|Ask 温迪 for music|温迪に曲を探してもらう|温迪에게 음악 요청하기
启用已授权聊天的搜歌和推荐|啟用已授權聊天的搜歌與推薦|Enable music search in authorized chats|許可した会話で曲の検索と推薦を有効にする|허용된 채팅에서 음악 검색 및 추천 활성화
回微信接入 →|返回微信連線 →|Back to WeChat connection →|WeChat 接続に戻る →|WeChat 연결로 돌아가기 →
添加范例|新增範例|Add example|表現例を追加|예시 추가
修改范例|修改範例|Edit example|表現例を編集|예시 편집
范例名称|範例名稱|Example name|表現例の名前|예시 이름
我的范例|我的範例|My examples|自分の表現例|내 예시
保存范例|儲存範例|Save example|表現例を保存|예시 저장
导出备份|匯出備份|Export backup|バックアップを書き出す|백업 내보내기
导入范例|匯入範例|Import examples|表現例をインポート|예시 가져오기
草稿/停用|草稿/停用|Draft / Disabled|下書き / 無効|초안 / 비활성화
启用这个范例|啟用這個範例|Enable this example|この表現例を有効にする|이 예시 활성화
场景标签（可选）|情境標籤（選填）|Scene tags (optional)|場面タグ（任意）|상황 태그 (선택)
当时的情景和必要前文（可选）|當時情境與必要前文（選填）|Context (optional)|場面と必要な前後関係（任意）|상황과 필요한 앞뒤 맥락 (선택)
对方说了什么|對方說了什麼|What they said|相手の発言|상대방의 말
原来的回复（可选，仅供你对照，不发给模型）|原來的回覆（選填，僅供對照，不傳給模型）|Original reply (optional; not sent to the model)|元の返信（任意、比較用。モデルには送りません）|기존 답장 (선택, 비교용이며 모델에 보내지 않음)
你希望温迪怎样回复|你希望溫迪如何回覆|Your preferred reply|望ましい返信|원하는 답장
取消等待|取消等待|Cancel waiting|待機をキャンセル|대기 취소
生成两份回答|產生兩份回答|Generate both replies|2 つの回答を生成|답변 두 개 생성
聊天空间|聊天空間|Chat spaces|チャットスペース|채팅 공간
按聊天空间管理，私聊与群聊独立。|依聊天空間管理，私聊與群組各自獨立。|Manage memories separately for each direct chat and group.|個別チャットとグループごとに、記憶を分けて管理します。|개인 채팅과 그룹별로 기억을 따로 관리합니다.
长期记忆|長期記憶|Long-term memories|長期記憶|장기 기억
近期上下文|近期上下文|Recent context|最近の文脈|최근 맥락
历史搜索|歷史搜尋|History search|履歴検索|기록 검색
导入历史|匯入歷史|Import history|履歴をインポート|기록 가져오기
记忆设置|記憶設定|Memory settings|記憶の設定|기억 설정
备份与恢复|備份與還原|Backup & restore|バックアップと復元|백업 및 복원
数据库备份|資料庫備份|Database backup|データベースのバックアップ|데이터베이스 백업
自动整理|自動整理|Auto-organize|自動整理|자동 정리
立即整理|立即整理|Organize now|今すぐ整理|지금 정리
查看来源|查看來源|View sources|出典を見る|출처 보기
标记过时|標記過時|Mark outdated|古い情報としてマーク|오래된 정보로 표시
保存修改|儲存修改|Save changes|変更を保存|변경 사항 저장
合并重复|合併重複|Merge duplicates|重複を統合|중복 병합
确认导入|確認匯入|Confirm import|インポートを確定|가져오기 확인
导入预览|匯入預覽|Import preview|インポートのプレビュー|가져오기 미리 보기
选择文件|選擇檔案|Choose file|ファイルを選択|파일 선택
恢复备份|還原備份|Restore backup|バックアップを復元|백업 복원
全部|全部|All|すべて|전체
重置近期上下文|重設近期上下文|Reset recent context|最近の文脈をリセット|최근 맥락 초기화
清除全部记忆|清除全部記憶|Clear all memories|記憶をすべて消去|모든 기억 지우기
上传素材|上傳素材|Add media|素材を追加|미디어 추가
导入图片|匯入圖片|Import image|画像をインポート|이미지 가져오기
图片|圖片|Image|画像|이미지
动画表情|動態表情|Animated sticker|アニメーションスタンプ|움직이는 스티커
保存素材|儲存素材|Save media|素材を保存|미디어 저장
本机素材|本機素材|Local media|ローカル素材|로컬 미디어
来源|來源|Source|出典|출처
标题|標題|Title|タイトル|제목
内容|內容|Content|内容|내용
导入资料|匯入資料|Import sources|資料をインポート|자료 가져오기
保存资料|儲存資料|Save source|資料を保存|자료 저장
新建资料|新增資料|New source|資料を作成|자료 만들기
搜索资料|搜尋資料|Search sources|資料を検索|자료 검색
找功能，不用翻菜单。|找功能，不用翻選單。|Find features without hunting through menus.|メニューを探し回らずに、機能を見つける。|메뉴를 뒤지지 않고 기능을 찾으세요.
搜索功能|搜尋功能|Search features|機能を検索|기능 검색
清除搜索|清除搜尋|Clear search|検索をクリア|검색 지우기
没有找到匹配功能|找不到符合的功能|No matching features|一致する機能がありません|일치하는 기능 없음
打开页面 →|開啟頁面 →|Open page →|ページを開く →|페이지 열기 →
发送|傳送|Send|送信|보내기
清空当前对话|清空目前對話|Clear current chat|現在の会話を消去|현재 대화 비우기
模型设置|模型設定|Model settings|モデル設定|모델 설정
保存连接|儲存連線|Save connection|接続設定を保存|연결 저장
检查连接|檢查連線|Check connection|接続を確認|연결 확인
输出预算|輸出預算|Output budget|出力上限|출력 한도
本地测试记录|本機測試記錄|Local test history|ローカルのテスト履歴|로컬 테스트 기록
清空测试记录|清空測試記錄|Clear test history|テスト履歴を消去|테스트 기록 비우기
还没有测试记录|尚無測試記錄|No test history yet|テスト履歴はまだありません|테스트 기록이 없습니다
去测试 →|前往測試 →|Go to playground →|テストへ →|테스트로 이동 →
回复气泡|回覆氣泡|Message bubbles|返信の吹き出し|답장 말풍선
小气泡发送|小氣泡傳送|Send smaller bubbles|小さな吹き出しで送信|작은 말풍선으로 보내기
开启后，纯文字概念解释和闲聊可以在自然停顿处分条。含公式的讲解按约 150 字分条，优先保留完整句子和公式。建议、计划和代码沿用常规排版。关闭后，闲聊和纯文字解释恢复常规排版。保存后生效。|開啟後，純文字概念解釋和閒聊可在自然停頓處分條。含公式的講解每則約 150 字，優先保留完整句子和公式。建議、計畫及程式碼沿用常規排版。關閉後，閒聊和純文字解釋恢復常規排版。儲存後生效。|When enabled, chat and explanations without formulas split at natural pauses. Explanations with formulas use about 150 characters per bubble and keep sentences and formulas together where possible. Advice, plans and code keep their usual layout. Turn off for the usual chat and prose layout. Save to apply.|オンにすると雑談や文章だけの解説を自然な区切りで分けます。数式を含む解説は約150字ずつに分け、文と数式をできるだけ保ちます。助言、計画、コードは通常の形式を使います。オフにすると雑談や文章だけの解説も通常の形式に戻ります。保存すると反映されます。|켜면 일상 대화와 수식 없는 설명을 자연스럽게 끊어 보냅니다. 수식이 있는 설명은 약 150자씩 나누고 문장과 수식은 되도록 온전히 유지합니다. 조언, 계획, 코드는 기본 형식을 따릅니다. 끄면 일상 대화와 일반 설명도 기본 형식으로 돌아갑니다. 저장하면 적용됩니다.
在回复规则中切换并保存。纯文字概念可用小气泡，含公式的讲解按约 150 字自然分条。|在回覆規則中切換並儲存。純文字概念可用小氣泡，含公式的講解按約 150 字自然分條。|Save this setting in Reply rules. Plain explanations can use small bubbles. Explanations with formulas split at natural breaks about every 150 characters.|返信ルールで切り替えて保存します。文章だけの説明は短い吹き出しに、数式を含む解説は約150字を目安に分けます。|답장 규칙에서 변경하고 저장하세요. 수식 없는 설명은 작은 말풍선을 쓸 수 있고, 수식이 있으면 약 150자씩 자연스럽게 나눕니다.
私聊回复|私聊回覆|Direct chat replies|個別チャットの返信|개인 채팅 답장
群聊回复|群組回覆|Group chat replies|グループの返信|그룹 채팅 답장
保存回复规则|儲存回覆規則|Save reply rules|返信ルールを保存|답장 규칙 저장
全局暂停|全域暫停|Pause all replies|すべての返信を一時停止|모든 답장 일시 중지
连接设置|連線設定|Connection settings|接続設定|연결 설정
日常聊天|日常聊天|Everyday chat|日常会話|일상 대화
高级设置|進階設定|Advanced settings|詳細設定|고급 설정
展开|展開|Expand|開く|펼치기
收起|收合|Collapse|閉じる|접기
已保存|已儲存|Saved|保存済み|저장됨
操作未完成|操作尚未完成|Operation incomplete|操作が完了しませんでした|작업이 완료되지 않았습니다
导入配置|匯入設定|Import settings|設定をインポート|설정 가져오기
配置备份|設定備份|Settings backup|設定のバックアップ|설정 백업
打开数据文件夹|開啟資料夾|Open data folder|データフォルダーを開く|데이터 폴더 열기
文件|檔案|File|ファイル|파일
退出|結束|Quit|終了|종료
撤销|復原|Undo|元に戻す|실행 취소
重做|重做|Redo|やり直す|다시 실행
剪切|剪下|Cut|切り取り|잘라내기
复制|複製|Copy|コピー|복사
粘贴|貼上|Paste|貼り付け|붙여넣기
全选|全選|Select all|すべて選択|모두 선택
窗口|視窗|Window|ウィンドウ|창
最小化|最小化|Minimize|最小化|최소화
缩小|縮小|Zoom out|縮小|축소
放大|放大|Zoom in|拡大|확대
恢复默认大小|恢復預設大小|Reset zoom|ズームをリセット|확대/축소 초기화
帮助|說明|Help|ヘルプ|도움말
关于温迪 Bot|關於溫迪 Bot|About 温迪 Bot|温迪 Bot について|温迪 Bot 정보
导入 Bot 配置…|匯入 Bot 設定…|Import bot settings…|Bot 設定をインポート…|봇 설정 가져오기…
导出 Bot 配置…|匯出 Bot 設定…|Export bot settings…|Bot 設定をエクスポート…|봇 설정 내보내기…
`;
const more=`
先认识一下，它是谁。|先認識一下，它是誰。|Meet the character.|まずは、どんな相手か知ろう。|먼저 어떤 캐릭터인지 알아봐요.
名字、语气、性格。让每一句回复，都带一点它自己的样子。|名字、語氣、性格。讓每句回覆，都帶一點自己的樣子。|A name, a voice, a personality. Give every reply a character of its own.|名前、口調、性格。ひとつひとつの返信に、その子らしさを。|이름, 말투, 성격. 답장마다 그 캐릭터다움을 담아 보세요.
性格与回答要求|性格與回答要求|Personality & response instructions|性格と回答の指針|성격 및 답변 지침
说话风格|說話風格|Speaking style|話し方|말하기 스타일
打招呼的文案|打招呼的文字|Greeting text|挨拶の文章|인사 문구
微信对话预览|微信對話預覽|WeChat conversation preview|WeChat 会話のプレビュー|WeChat 대화 미리 보기
人设怎么写？|人設怎麼寫？|Writing a persona|人格設定の書き方|페르소나 작성 방법
用于后台预览；微信昵称需在微信 App 中单独修改。|用於後台預覽；微信暱稱需在微信 App 中另外修改。|Used in this app. Change the WeChat nickname separately in WeChat.|このアプリ内の表示名です。WeChat の名前は WeChat 側で変更してください。|이 앱에서 사용하는 이름입니다. WeChat 닉네임은 WeChat에서 따로 변경하세요.
最多200,000字符，同时用于 AI 试聊与微信自动回复。|最多200,000字元，同時用於 AI 試聊與微信自動回覆。|Up to 200,000 characters, used for both the playground and WeChat replies.|最大 200,000 文字。テストと WeChat 自動返信の両方で使用します。|최대 200,000자로 테스트와 WeChat 자동 답장에 함께 사용됩니다.
温柔自然 · 像朋友一样|溫柔自然 · 像朋友一樣|Warm and natural · Like a friend|優しく自然に · 友達のように|다정하고 자연스럽게 · 친구처럼
简洁直接 · 先说重点|簡潔直接 · 先說重點|Concise and direct · Key points first|簡潔に · 要点から|간결하고 직접적으로 · 핵심부터
轻松俏皮 · 多一点趣味|輕鬆俏皮 · 多一點趣味|Relaxed and playful · A little fun|気楽でおちゃめ · 少しの遊び心|편안하고 장난스럽게 · 약간의 재미
用 {name} 自动替换成 Bot 名称。此文案也用于本地演示。|用 {name} 自動替換為 Bot 名稱。此文字也用於本機示範。|Use {name} for the persona name. This text is also used in the local preview.|{name} は人格名に置き換わります。ローカルのプレビューにも使います。|{name}은 페르소나 이름으로 바뀝니다. 로컬 미리 보기에도 사용됩니다.
新建预览|新增預覽|New persona preview|新しい人格のプレビュー|새 페르소나 미리 보기
已保存配置|已儲存設定|Saved settings|保存済み設定|저장된 설정
把它当作一个新朋友来介绍|把它當作新朋友來介紹|Introduce them like a new friend|新しい友達を紹介するように|새 친구를 소개하듯 작성하세요
它叫什么，是什么样的性格？|它叫什麼，是什麼性格？|What is their name and personality?|名前は？どんな性格？|이름과 성격은 어떤가요?
回答要简短，还是仔细解释？|回答要簡短，還是仔細解釋？|Short answers or detailed explanations?|短く答える？詳しく説明する？|짧게 답할까요, 자세히 설명할까요?
不知道时，是否直接说不知道？|不知道時，是否直接說不知道？|Should they say when they do not know?|知らないときは、そう伝える？|모를 때는 모른다고 말할까요?
明确它是 AI，避免冒充真人。|明確它是 AI，避免冒充真人。|Keep the technical identity honest; do not impersonate a real person.|技術的な身元は正直にし、実在の人物を装わないように。|기술적 정체성은 정직하게 밝히고 실존 인물을 사칭하지 않도록 하세요.
配置仅保存在本机应用，可导出备份|設定僅儲存在本機應用，可匯出備份|Saved locally; export a backup whenever you need|設定はローカルに保存され、書き出せます|설정은 로컬에 저장되며 백업할 수 있습니다
什么时候开口，由你决定。|什麼時候開口，由你決定。|You decide when to reply.|いつ返事をするかは、あなた次第。|언제 답할지는 직접 정하세요.
先从私聊直答、群聊 @回复开始，让它自然地参与对话。|先從私聊直接回覆、群組 @回覆開始，自然參與對話。|Start with direct chats and group mentions, then tune participation.|まずは個別チャットとグループのメンションから、自然な会話へ。|개인 채팅과 그룹 멘션 답장부터 자연스럽게 대화에 참여해 보세요.
消息触发|訊息觸發|Message triggers|返信の条件|메시지 응답 조건
私聊自动回复|私聊自動回覆|Direct chat auto-replies|個別チャットの自動返信|개인 채팅 자동 답장
启用群聊回复|啟用群組回覆|Enable group replies|グループ返信を有効にする|그룹 답장 활성화
本地预览仅在被提及时回复|本機預覽僅在被提及時回覆|Preview: reply only when mentioned|プレビューではメンション時のみ返信|미리 보기: 멘션될 때만 답장
显示引用效果|顯示引用效果|Show quoted message preview|引用のプレビューを表示|인용 미리 보기 표시
实时联网查询|即時連網查詢|Live web search|最新情報のウェブ検索|실시간 웹 검색
按需查询最新公开消息|按需查詢最新公開資訊|Search for current public information when needed|必要なときに最新の公開情報を検索|필요할 때 최신 공개 정보 검색
测试群与回复长度|測試群與回覆長度|Test groups & reply length|テストグループと返信の長さ|테스트 그룹 및 답장 길이
允许回复的群名|允許回覆的群組名稱|Allowed group names|返信を許可するグループ名|답장을 허용할 그룹 이름
本地固定示例最大字数|本機固定範例最大字數|Local example character limit|ローカルの固定例の文字数上限|로컬 고정 예시 글자 수 제한
回复总开关|回覆總開關|Master reply switch|返信のメインスイッチ|전체 답장 스위치
暂停所有回复|暫停所有回覆|Pause all replies|すべての返信を一時停止|모든 답장 일시 중지
推荐的第一版规则|建議的初始規則|Suggested starting rules|最初におすすめのルール|처음에 권장하는 규칙
收到其他人的新私聊时直接回复。|收到其他人的新私聊時直接回覆。|Reply when a new direct message arrives.|新しい個別メッセージに返信します。|새 개인 메시지를 받으면 답장합니다.
在允许的群里回复。普通消息的接话概率在微信接入的群聊授权列表逐群设置。|在允許的群組回覆。普通訊息的接話機率可在微信連線的群組授權清單逐群設定。|Reply in allowed groups. Set random replies per group in WeChat connection.|許可したグループで返信します。通常メッセージへの確率返信は接続ページでグループごとに設定します。|허용된 그룹에서 답장합니다. 일반 메시지의 확률 답장은 WeChat 연결에서 그룹별로 설정하세요.
微信实聊使用真实 @、点名和这个群单独开启的接话概率。|微信實際聊天使用真正 @、點名和該群獨立開啟的接話機率。|Live chats use real mentions, persona names and each group's random-reply setting.|実際の会話ではメンション、人格名、グループ別の確率設定を使います。|실제 채팅은 멘션, 페르소나 이름 및 그룹별 확률 설정을 사용합니다.
保存后暂停本地演示及微信自动回复。|儲存後暫停本機示範與微信自動回覆。|Saving pauses both the local preview and WeChat auto-replies.|保存すると、ローカルのデモと WeChat 自動返信を一時停止します。|저장하면 로컬 데모와 WeChat 자동 답장이 일시 중지됩니다.
私聊：直接回复。|私聊：直接回覆。|Direct chats: reply directly.|個別チャット：直接返信。|개인 채팅: 바로 답장.
群聊：仅在被 @时回复。|群組：僅在被 @時回覆。|Groups: reply when mentioned.|グループ：メンション時のみ返信。|그룹: 멘션될 때 답장.
先只启用一个测试群。|先只啟用一個測試群。|Start with one test group.|まずはテスト用グループをひとつ。|처음에는 테스트 그룹 하나만 켜세요.
每个私聊与群聊分别维护上下文。|每個私聊與群組分別維護上下文。|Keep each chat's context separate.|会話ごとに文脈を分けます。|채팅별 맥락을 따로 유지합니다.
保存后，去聊天测试检查触发效果|儲存後，前往聊天測試檢查觸發效果|Save, then check triggers in the playground|保存後、チャットテストで反応を確認|저장 후 채팅 테스트에서 응답 조건 확인
慢慢教会它，怎样接你的话。|慢慢教會它，怎樣接你的話。|Shape a more natural voice.|自然な受け答えを、少しずつ。|더 자연스러운 말투를 만들어 가세요.
核心人设保持独立。把满意的表达存成范例，相关时参考，随时可以撤回。|核心人設保持獨立。將滿意的表達存成範例，相關時參考，隨時可撤回。|Keep the core persona separate. Save good replies as relevant, removable examples.|核となる人格は独立したまま。よい返信を参考例として保存し、いつでも取り消せます。|핵심 페르소나는 따로 유지합니다. 좋은 답장을 참고 예시로 저장하고 언제든 해제할 수 있습니다.
同一个问题，对照看看|同一個問題，對照看看|Compare two answers|同じ質問で比べる|같은 질문으로 비교하기
检查百科与回复（固定平抛关键词，1次API请求）|檢查百科與回覆（固定平拋關鍵詞，1次API請求）|Check encyclopedia replies (fixed physics query; 1 API call)|百科の回答を確認（物理の固定質問、API 1 回）|백과 답장 확인 (고정 물리 질문, API 1회)
检查记忆读写（本机副本，不调用AI）|檢查記憶讀寫（本機副本，不呼叫AI）|Test memory on a local copy (no AI call)|ローカルのコピーで記憶をテスト（AI 不使用）|로컬 복사본에서 기억 테스트 (AI 호출 없음)
检查工具连接（最多2次API请求）|檢查工具連線（最多2次API請求）|Check tools (up to 2 API calls)|ツール接続を確認（API 最大 2 回）|도구 연결 확인 (API 최대 2회)
保存间隔与窗口|儲存間隔與視窗|Save interval & context window|間隔と文脈範囲を保存|간격 및 맥락 범위 저장
刷新聊天名称|重新整理聊天名稱|Refresh chat names|チャット名を更新|채팅 이름 새로 고침
备份记忆数据库|備份記憶資料庫|Back up memory database|記憶データベースをバックアップ|기억 데이터베이스 백업
恢复记忆数据库|還原記憶資料庫|Restore memory database|記憶データベースを復元|기억 데이터베이스 복원
选择聊天空间|選擇聊天空間|Choose a chat space|チャットスペースを選択|채팅 공간 선택
立即整理（一次API请求）|立即整理（一次API請求）|Organize now (1 API call)|今すぐ整理（API 1 回）|지금 정리 (API 1회)
查看与编辑长期记忆|查看與編輯長期記憶|View & edit long-term memories|長期記憶を表示・編集|장기 기억 보기 및 편집
清除长期记忆|清除長期記憶|Clear long-term memories|長期記憶を消去|장기 기억 지우기
清除全部记忆与历史|清除全部記憶與歷史|Clear all memories & history|記憶と履歴をすべて消去|모든 기억 및 기록 지우기
人工添加的共享资料，与私人聊天记忆分开。|手動新增的共享資料，與私人聊天記憶分開。|Manually added shared sources, separate from private chat memories.|手動で追加する共有資料。私的な会話の記憶とは別に管理します。|수동으로 추가한 공유 자료이며 개인 채팅 기억과 분리됩니다.
批量管理与备份|批次管理與備份|Batch tools & backup|一括管理とバックアップ|일괄 관리 및 백업
批量导入 JSON|批次匯入 JSON|Batch import JSON|JSON を一括インポート|JSON 일괄 가져오기
导出 JSON|匯出 JSON|Export JSON|JSON をエクスポート|JSON 내보내기
从文件恢复|從檔案還原|Restore from file|ファイルから復元|파일에서 복원
恢复上一版|還原上一版|Restore previous version|前の版に戻す|이전 버전 복원
资料与来源|資料與來源|Sources & references|資料と出典|자료 및 출처
添加资料|新增資料|Add source|資料を追加|자료 추가
保存公开资料|儲存公開資料|Save public source|公開資料を保存|공개 자료 저장
取消编辑|取消編輯|Cancel editing|編集をキャンセル|편집 취소
已启用的素材可用“发图：名称或标签”请求发送。WeRC 支持原生 GIF 表情。|已啟用的素材可用「发图：名稱或標籤」要求傳送。WeRC 支援原生 GIF 表情。|Request enabled media with “发图: name or tag”. WeRC supports native GIF stickers.|有効な素材は「发图：名前やタグ」で送信できます。WeRC はネイティブ GIF スタンプに対応しています。|활성 소재는 “发图: 이름 또는 태그”로 요청할 수 있습니다. WeRC는 네이티브 GIF 스티커를 지원합니다.
微信收藏表情|微信收藏表情|Saved WeChat stickers|WeChat のお気に入りスタンプ|WeChat 즐겨찾기 스티커
接收下一张收藏表情|接收下一張收藏表情|Import the next sticker|次のスタンプを取り込む|다음 스티커 가져오기
按收藏顺序连续接收|依收藏順序連續接收|Import stickers in order|保存した順番で連続取り込み|저장한 순서대로 연속 가져오기
检查发图理解（最多4次API请求，不发微信）|檢查發圖理解（最多4次API請求，不傳微信）|Test image intent (up to 4 API calls; no WeChat send)|画像送信の意図をテスト（API 最大 4 回、WeChat 送信なし）|이미지 요청 이해 테스트 (API 최대 4회, WeChat 전송 없음)
导入并启用基础表情|匯入並啟用基本表情|Import & enable basic stickers|基本スタンプを取り込み、有効化|기본 스티커 가져오기 및 활성화
导入并启用3张动画表情|匯入並啟用3張動態表情|Import & enable 3 animated stickers|動画スタンプ 3 枚を取り込み、有効化|움직이는 스티커 3개 가져오기 및 활성화
批量导入图片或动图|批次匯入圖片或動圖|Batch import images or GIFs|画像や GIF を一括取り込み|이미지 또는 GIF 일괄 가져오기
批量导入素材包|批次匯入素材包|Import a media pack|素材パックを取り込む|미디어 팩 가져오기
导入温迪现有头像|匯入溫迪現有頭像|Import the current 温迪 avatar|現在の温迪アイコンを取り込む|현재 温迪 아바타 가져오기
搜一首歌，或换种心情。|搜一首歌，或換種心情。|Find a song. Change the mood.|曲を探して、気分を変えて。|노래를 찾고 기분을 바꿔 보세요.
只使用QQ音乐官方搜索。每首一条消息，依次显示歌名、歌曲介绍和可点击的QQ音乐链接；不下载音源、不代开会员。|僅使用QQ音樂官方搜尋。每首一則訊息，依序顯示歌名、介紹與可點擊連結；不下載音源、不代開會員。|Official QQ Music search. Each song includes its title, introduction and a clickable link. No audio downloads or subscriptions.|QQ Music の公式検索を使用。曲名、紹介、リンクを 1 曲ずつ送ります。音源のダウンロードや会員登録は行いません。|QQ Music 공식 검색을 사용합니다. 곡마다 제목, 소개, 링크를 보냅니다. 음원 다운로드나 구독 가입은 하지 않습니다.
检查搜索连接（固定“晴天”，不发微信）|檢查搜尋連線（固定「晴天」，不傳微信）|Check search (fixed “晴天” query; no WeChat send)|検索を確認（「晴天」で検索、WeChat 送信なし）|검색 연결 확인 (“晴天” 고정 검색, WeChat 전송 없음)
每次测试，都有迹可循。|每次測試，都有跡可循。|Keep track of every test.|テストの履歴を、振り返る。|모든 테스트를 기록으로 확인하세요.
只展示本机应用中的演示记录，不包含任何真实微信聊天。|僅顯示本機應用的示範記錄，不包含真實微信聊天。|Local demo history only. Real WeChat chats are not included.|ローカルのデモ履歴のみです。実際の WeChat 会話は含みません。|로컬 데모 기록만 표시하며 실제 WeChat 대화는 포함하지 않습니다.
搜索想做的事，看看功能的作用，再直接跳到对应页面。这里只导航，不会替你改设置、删除数据或发起测试。|搜尋想做的事，查看功能用途，再跳至對應頁面。僅導覽，不會修改設定、刪除資料或開始測試。|Search what you want to do and jump to its settings. Navigation never changes settings, deletes data or runs tests.|やりたいことを検索して設定へ移動。ここから設定の変更、データの削除、テストの実行は行いません。|원하는 작업을 검색해 설정으로 이동하세요. 탐색만으로 설정을 변경하거나 데이터를 삭제하거나 테스트를 실행하지 않습니다.
你想找什么|你想找什麼|What are you looking for?|何を探していますか？|무엇을 찾으시나요?
搜索功能、用途或关键词|搜尋功能、用途或關鍵字|Search features, uses or keywords|機能・用途・キーワードを検索|기능, 용도 또는 키워드 검색
清空搜索|清空搜尋|Clear search|検索をクリア|검색 지우기
实时联网与最新消息|即時連網與最新資訊|Live web & current information|最新情報のウェブ検索|실시간 웹 및 최신 정보
自动学习聊天风格|自動學習聊天風格|Learn chat style automatically|会話スタイルの自動学習|대화 스타일 자동 학습
查看学习进度和表达参考|查看學習進度與表達參考|Learning progress & style guidance|学習状況と表現の参考|학습 진행 및 표현 참고
工作台开启微信监听|從工作台開啟微信監聽|Start listening from the dashboard|ダッシュボードで WeChat 受信を開始|대시보드에서 WeChat 수신 시작
接收微信引用与后台引用回复|接收微信引用與背景引用回覆|Receive quotes & reply with quotes|引用の受信とバックグラウンド引用返信|인용 수신 및 백그라운드 인용 답장
点歌链接与听歌偏好|點歌連結與聽歌偏好|Music links & preferences|曲のリンクと好み|음악 링크 및 취향
本机聊天记忆自检|本機聊天記憶自我檢查|Local memory self-check|ローカル記憶の自己診断|로컬 기억 자체 검사
角色、人设与说话方式|角色、人設與說話方式|Character, persona & voice|キャラクター・人格・話し方|캐릭터, 페르소나 및 말투
暂停或恢复自动回复|暫停或恢復自動回覆|Pause or resume auto-replies|自動返信の停止・再開|자동 답장 중지 및 재개
私聊与群聊回复开关|私聊與群組回覆開關|Direct & group reply switches|個別・グループ返信の切り替え|개인 및 그룹 답장 스위치
私聊备注|私聊備註|Contact labels|連絡先の表示名|친구 표시 이름
好友、群聊授权|好友、群組授權|Contact & group access|連絡先・グループの権限|친구 및 그룹 권한
查看微信后端|查看微信後端|WeChat backend|WeChat バックエンド|WeChat 백엔드
群聊概率回复|群組機率回覆|Random group replies|グループの確率返信|그룹 확률 답장
群名称与群成员|群組名稱與成員|Group names & members|グループ名とメンバー|그룹 이름 및 구성원
每日处理额度|每日處理額度|Daily message allowance|1 日の処理上限|일일 메시지 한도
逐条发送记录|逐則傳送記錄|Per-message send history|メッセージごとの送信履歴|메시지별 전송 기록
接收通道与健康检查|接收通道與狀態檢查|Reception channel & health|受信経路とヘルスチェック|수신 채널 및 상태 검사
右下角连接提醒|右下角連線提醒|Connection notifications|接続通知|연결 알림
查看模型用量与缓存命中|查看模型用量與快取命中|Model usage & cache hits|モデル使用量とキャッシュ|모델 사용량 및 캐시 적중
发送动画表情与导入素材包|傳送動態表情與匯入素材包|Animated stickers & media packs|動画スタンプと素材パック|움직이는 스티커 및 미디어 팩
QQ音乐授权与搜索测试|QQ音樂授權與搜尋測試|QQ Music authorization & search test|QQ Music の認証と検索テスト|QQ Music 인증 및 검색 테스트
查看资料库和转移公开资料|查看資料庫與移轉公開資料|Browse & move public sources|公開資料の閲覧と移行|공개 자료 보기 및 이동
AI服务、模型和密钥|AI服務、模型與金鑰|AI service, model & key|AI サービス、モデル、キー|AI 서비스, 모델 및 키
本机真实AI试聊|本機真實AI試聊|Live model playground|実モデルのチャットテスト|실제 모델 채팅 테스트
表达范例与说话调教|表達範例與說話調整|Style examples & tuning|表現例と話し方の調整|표현 예시 및 조정
范例导入、导出和对照|範例匯入、匯出與對照|Import, export & compare examples|表現例の入出力と比較|예시 가져오기, 내보내기 및 비교
聊天记忆总开关|聊天記憶總開關|Memory master switch|記憶のメインスイッチ|기억 전체 스위치
近期上下文窗口|近期上下文視窗|Recent context window|最近の文脈の範囲|최근 맥락 범위
长期记忆与来源|長期記憶與來源|Long-term memories & sources|長期記憶と出典|장기 기억 및 출처
后台自动整理|背景自動整理|Background organization|バックグラウンド整理|백그라운드 정리
手动整理记忆|手動整理記憶|Organize memory manually|記憶を手動で整理|기억 수동 정리
删除、清除或重置记忆|刪除、清除或重設記憶|Delete, clear or reset memories|記憶の削除・消去・リセット|기억 삭제, 지우기 및 초기화
真实历史搜索|真實歷史搜尋|Search actual chat history|実際の会話履歴を検索|실제 채팅 기록 검색
导入TXT或JSON聊天|匯入TXT或JSON聊天|Import TXT or JSON chats|TXT・JSON の会話を取り込む|TXT 또는 JSON 대화 가져오기
多人群历史映射导入|多人群組歷史對應匯入|Import group history with sender mapping|発言者を対応づけてグループ履歴を取り込む|발신자를 연결하여 그룹 기록 가져오기
记忆数据库备份与恢复|記憶資料庫備份與還原|Memory backup & restore|記憶のバックアップと復元|기억 백업 및 복원
只读Agent与工具轨迹|唯讀Agent與工具軌跡|Read-only agent & tool traces|読み取り専用 Agent とツール履歴|읽기 전용 에이전트 및 도구 기록
时间、日期与相对时间|時間、日期與相對時間|Time, date & relative time|時刻・日付・相対時間|시간, 날짜 및 상대 시간
公开百科查询|公開百科查詢|Public encyclopedia search|公開百科の検索|공개 백과 검색
人工公开资料库|手動公開資料庫|Curated public sources|手動で管理する公開資料|수동 관리 공개 자료
图片、表情素材管理|圖片、表情素材管理|Manage images & stickers|画像・スタンプの管理|이미지 및 스티커 관리
接收微信爱心栏表情|接收微信愛心欄表情|Import saved WeChat stickers|WeChat のお気に入りスタンプを取り込む|WeChat 즐겨찾기 스티커 가져오기
语境图片回复开关|情境圖片回覆開關|Contextual image replies|文脈に合わせた画像返信|맥락에 맞는 이미지 답장
明确要求温迪发图|明確要求溫迪傳圖|Request an image directly|画像の送信を直接依頼|직접 이미지 요청
按聊天分配人格|依聊天分配人格|Assign personas per chat|会話ごとに人格を割り当てる|채팅별 페르소나 지정
多人格与快速切换|多人格與快速切換|Multiple personas & switching|複数の人格と切り替え|여러 페르소나 및 전환
普通图片识别|一般圖片辨識|Image understanding|画像の理解|이미지 이해
微信语音识别|微信語音辨識|WeChat voice recognition|WeChat 音声認識|WeChat 음성 인식
动画表情理解|動態表情理解|Animated sticker understanding|動画スタンプの理解|움직이는 스티커 이해
PDF、Word、PPT、Excel文档理解|PDF、Word、PPT、Excel文件理解|PDF, Word, PPT & Excel understanding|PDF・Word・PPT・Excel の理解|PDF, Word, PPT 및 Excel 이해
微信视频与 MP4 文件理解|微信影片與 MP4 檔案理解|WeChat video & MP4 understanding|WeChat 動画と MP4 の理解|WeChat 영상 및 MP4 이해
QQ音乐搜歌与推荐|QQ音樂搜歌與推薦|QQ Music search & recommendations|QQ Music の検索とおすすめ|QQ Music 검색 및 추천
运行状态与模型错误|執行狀態與模型錯誤|Runtime status & model errors|動作状況とモデルエラー|실행 상태 및 모델 오류
本地演示测试记录|本機示範測試記錄|Local demo history|ローカルのデモ履歴|로컬 데모 기록
导出角色与规则配置|匯出角色與規則設定|Export personas & rules|人格とルールをエクスポート|페르소나 및 규칙 내보내기
连接普通微信号|連線一般微信帳號|Connect a personal WeChat account|個人の WeChat アカウントを接続|개인 WeChat 계정 연결
原生微信已连接|原生微信已連線|Native WeChat connected|WeChat ネイティブ接続済み|WeChat 네이티브 연결됨
微信尚未连接|微信尚未連線|WeChat not connected|WeChat 未接続|WeChat 연결 안 됨
AI 自动回复|AI 自動回覆|AI auto-replies|AI 自動返信|AI 자동 답장
固定回复验证|固定回覆驗證|Fixed-reply test|固定返信のテスト|고정 답장 테스트
已配置|已設定|Configured|設定済み|설정됨
待验证|待驗證|Not verified|未検証|확인 필요
原生已确认（手机未核实）|原生已確認（手機尚未核實）|Native confirmation (not verified on phone)|ネイティブ確認済み（スマホ未確認）|네이티브 확인됨 (휴대폰 미확인)
WeRC 已入队，送达待确认|WeRC 已排入佇列，送達待確認|Queued by WeRC; delivery unconfirmed|WeRC のキューに追加、配信は未確認|WeRC 대기열 등록, 도착 미확인
结果未知，不重发|結果未知，不重新傳送|Unknown result; no resend|結果不明、再送しません|결과 불명, 재전송 안 함
正在提交|正在提交|Submitting|送信処理中|전송 처리 중
发送前已取消|傳送前已取消|Canceled before sending|送信前にキャンセル|전송 전 취소됨
微信后端|微信後端|WeChat backend|WeChat バックエンド|WeChat 백엔드
当前连接|目前連線|Current connection|現在の接続|현재 연결
检查能否切换到 Alpha|檢查能否切換至 Alpha|Check Alpha compatibility|Alpha への切り替えを確認|Alpha 호환성 확인
刷新发送记录|重新整理傳送記錄|Refresh send history|送信履歴を更新|전송 기록 새로 고침
微信原生引用|微信原生引用|Native WeChat quotes|WeChat ネイティブ引用|WeChat 네이티브 인용
微信原生引用已就绪|微信原生引用已就緒|Native quotes ready|ネイティブ引用の準備完了|네이티브 인용 준비 완료
显示手机验证提醒|顯示手機驗證提醒|Show phone test reminder|スマホ確認の通知を表示|휴대폰 테스트 알림 표시
连接方式|連線方式|Provider|接続方式|연결 방식
API 基础地址|API 基礎位址|API base URL|API ベース URL|API 기본 URL
模型 ID|模型 ID|Model ID|モデル ID|모델 ID
保存 AI 连接|儲存 AI 連線|Save AI connection|AI 接続を保存|AI 연결 저장
读取模型（不试聊）|讀取模型（不試聊）|List models (no generation)|モデル一覧を取得（生成なし）|모델 목록 (생성 없음)
新对话|新對話|New chat|新しい会話|새 대화
让它开口|讓它開口|Bring the voice to life|声を届けよう|목소리를 들려주세요
人设沿用|沿用人設|Current persona|現在の人格を使用|현재 페르소나 사용
收藏 / 改写为范例|收藏 / 改寫為範例|Save / Rewrite as example|保存・書き換えて表現例にする|저장 / 예시로 수정
从一句「你好」开始|從一句「你好」開始|Start with a hello|「こんにちは」から始めよう|인사 한마디로 시작하세요
使用已保存的模型连接即可试聊；需要更换时展开右侧连接设置。|使用已儲存的模型連線試聊；需要更換時展開右側設定。|Use the saved model connection. Expand connection settings to change it.|保存済みのモデルでテストできます。変更するときは接続設定を開いてください。|저장된 모델로 테스트합니다. 변경하려면 연결 설정을 펼치세요.
关闭温迪后本页对话清空|關閉溫迪後本頁對話清空|This test chat clears when 温迪 closes|温迪 を閉じると、このテスト会話は消去されます|温迪를 닫으면 이 테스트 대화가 지워집니다
发给 AI 的消息|傳給 AI 的訊息|Message to the model|モデルへのメッセージ|모델에 보낼 메시지
输入一条新消息…|輸入一則新訊息…|Type a new message…|新しいメッセージを入力…|새 메시지 입력…
发送 ↗|傳送 ↗|Send ↗|送信 ↗|보내기 ↗
使用系统加密保存在本机|使用系統加密儲存於本機|Save on this device using system encryption|システム暗号化でこのデバイスに保存|시스템 암호화를 사용하여 이 기기에 저장
`;
const connection=`
先在这里，和温迪聊聊。|先在這裡，和溫迪聊聊。|Try a conversation here.|まずは、ここで話してみよう。|먼저 여기서 대화해 보세요.
使用已保存的人设生成回答。本页可单独试聊；微信自动回复请到“微信接入”开启。|使用已儲存的人設產生回答。本頁可獨立試聊；微信自動回覆請至「微信連線」開啟。|Test the saved persona here. Start WeChat auto-replies from WeChat connection.|保存済みの人格でテストします。WeChat 自動返信は接続ページで開始してください。|저장된 페르소나로 테스트합니다. WeChat 자동 답장은 연결 페이지에서 시작하세요.
规则演示|規則示範|Rule demo|ルールのデモ|규칙 데모
启动 OFM 并读取模型|啟動 OFM 並讀取模型|Start OFM & list models|OFM を起動してモデルを取得|OFM 시작 및 모델 목록
连接 OFM 桌面版|連線 OFM 桌面版|Connect OFM desktop|OFM デスクトップに接続|OFM 데스크톱 연결
移除当前连接密钥|移除目前連線金鑰|Remove current connection key|現在の接続キーを削除|현재 연결 키 삭제
连接温迪的微信小号。|連線溫迪的微信小號。|Connect the 温迪 WeChat account.|温迪の WeChat アカウントを接続。|温迪의 WeChat 계정을 연결하세요.
通过当前微信后端收发，无需保持微信窗口前台。|透過目前微信後端收發，無需保持微信視窗在前景。|Send and receive through the current backend. WeChat can stay in the background.|現在のバックエンドで送受信します。WeChat を前面に出す必要はありません。|현재 백엔드로 송수신합니다. WeChat을 앞에 둘 필요가 없습니다.
关闭所有来源|關閉所有來源|Disable all sources|すべての学習元を無効にする|모든 학습 출처 비활성화
连接设置 ↓|連線設定 ↓|Connection settings ↓|接続設定 ↓|연결 설정 ↓
好友私聊|好友私聊|Direct chats|個別チャット|개인 채팅
添加授权|新增授權|Grant access|権限を追加|권한 부여
连接状态|連線狀態|Connection status|接続状態|연결 상태
保存每日上限|儲存每日上限|Save daily limit|1 日の上限を保存|일일 한도 저장
接收通道巡检|接收通道巡查|Reception health check|受信経路の点検|수신 채널 점검
检查本机微信|檢查本機微信|Check local WeChat|ローカルの WeChat を確認|로컬 WeChat 확인
连接并验证固定回复|連線並驗證固定回覆|Connect & test a fixed reply|接続して固定返信をテスト|연결 및 고정 답장 테스트
检查接收通道|檢查接收通道|Check reception channel|受信経路を確認|수신 채널 확인
测试图片发送|測試圖片傳送|Test image sending|画像送信をテスト|이미지 전송 테스트
测试收图识别|測試收圖辨識|Test image understanding|受信画像の理解をテスト|수신 이미지 이해 테스트
测试表情识别|測試表情辨識|Test sticker understanding|スタンプの理解をテスト|스티커 이해 테스트
检查右下角提醒|檢查右下角提醒|Test desktop notification|デスクトップ通知をテスト|데스크톱 알림 테스트
停止自动回复|停止自動回覆|Stop auto-replies|自動返信を停止|자동 답장 중지
已有设置保留|已有設定保留|Existing settings preserved|既存の設定を保持|기존 설정 유지
接话概率|接話機率|Reply probability|返信の確率|답장 확률
这个群的接话概率|這個群組的接話機率|Reply probability for this group|このグループの返信確率|이 그룹의 답장 확률
保存概率|儲存機率|Save probability|確率を保存|확률 저장
开启概率回复|開啟機率回覆|Enable random replies|確率返信を有効にする|확률 답장 활성화
关闭概率回复|關閉機率回覆|Disable random replies|確率返信を無効にする|확률 답장 비활성화
停止从此聊天学习|停止從此聊天學習|Stop learning from this chat|この会話からの学習を停止|이 대화에서 학습 중지
从此聊天学习|從此聊天學習|Learn from this chat|この会話から学習|이 대화에서 학습
加入授权列表以设置概率|加入授權清單以設定機率|Add to access list to set probability|権限リストに追加して確率を設定|권한 목록에 추가하여 확률 설정
查看当前表达参考|查看目前表達參考|View current style guidance|現在の表現参考を表示|현재 표현 참고 보기
保存分配|儲存分配|Save assignment|割り当てを保存|지정 저장
默认温迪|預設溫迪|Default: 温迪|既定：温迪|기본: 温迪
素材名称|素材名稱|Media name|素材名|소재 이름
名称|名稱|Name|名前|이름
情绪与适用情景标签|情緒與適用情境標籤|Emotion & situation tags|感情と場面のタグ|감정 및 상황 태그
允许以后选用|允許之後選用|Allow future use|今後の選択を許可|이후 사용 허용
保存名称与标签|儲存名稱與標籤|Save name & tags|名前とタグを保存|이름 및 태그 저장
预览|預覽|Preview|プレビュー|미리 보기
结束本批接收|結束本次接收|Finish this batch|今回の取り込みを終了|이번 일괄 수신 종료
取消接收|取消接收|Cancel capture|取り込みをキャンセル|수신 취소
我确认所选素材有权供温迪使用|我確認所選素材有權供溫迪使用|I have permission to use these media in 温迪|これらの素材を温迪で使用する権利があります|이 소재를 温迪에서 사용할 권한이 있습니다
允许温迪结合语境偶尔用图片接话|允許溫迪依情境偶爾用圖片接話|Allow occasional image replies that fit the conversation|会話に合う場合、時々画像で返信することを許可|대화에 맞을 때 가끔 이미지로 답장 허용
人格标签|人格標籤|Persona tabs|人格タブ|페르소나 탭
标签选择当前编辑的人格。|標籤選擇目前編輯的人格。|Tabs choose the persona to edit.|タブで編集する人格を選びます。|탭에서 편집할 페르소나를 선택합니다.
正在读取人格…|正在讀取人格…|Loading personas…|人格を読み込み中…|페르소나 불러오는 중…
搜索名称、场景或内容|搜尋名稱、情境或內容|Search name, scene or content|名前、場面、内容を検索|이름, 상황 또는 내용 검색
搜索范例|搜尋範例|Search examples|表現例を検索|예시 검색
正在读取本机音乐设置…|正在讀取本機音樂設定…|Loading local music settings…|ローカルの音楽設定を読み込み中…|로컬 음악 설정 불러오는 중…
已保存，当前未启用|已儲存，目前尚未啟用|Saved, currently disabled|保存済み、現在は無効|저장됨, 현재 비활성화
已配置，尚待检索检查|已設定，等待搜尋檢查|Configured, search check pending|設定済み、検索確認待ち|설정됨, 검색 확인 필요
上次检索检查成功|上次搜尋檢查成功|Last search check succeeded|前回の検索確認に成功|최근 검색 확인 성공
尚未配置QQ音乐Key|尚未設定QQ音樂Key|QQ Music key not configured|QQ Music キー未設定|QQ Music 키 미설정
加密连接暂不可读|暫時無法讀取加密連線|Encrypted connection unreadable|暗号化された接続情報を読めません|암호화된 연결 정보를 읽을 수 없음
我允许将已授权聊天明确发来的搜歌关键词送到QQ音乐，并把公开歌曲结果回复该聊天；不读取我的私人听歌历史|我允許將授權聊天明確提供的搜歌關鍵字傳至QQ音樂，並回傳公開歌曲結果；不讀取私人聽歌歷史|I allow explicit music queries from authorized chats to be sent to QQ Music and public results returned to that chat. My private listening history is not read.|許可した会話の明示的な曲検索語を QQ Music に送り、公開結果をその会話に返すことに同意します。個人の再生履歴は読みません。|허용된 채팅의 명시적인 음악 검색어를 QQ Music에 보내고 공개 결과를 해당 채팅에 답장하는 데 동의합니다. 개인 청취 기록은 읽지 않습니다.
允许将本页新消息、最近最多八轮对话和角色设定发往所选服务；所选服务按其隐私与计费规则处理。|允許將本頁新訊息、最近最多八輪對話與角色設定傳至所選服務；依其隱私與計費規則處理。|Allow this page's messages, up to eight recent turns and the persona prompt to be sent to the selected service under its privacy and billing rules.|このページの新規メッセージ、直近最大 8 往復の会話、人格設定を、選択したサービスのプライバシー・料金規則に従って送信することを許可します。|이 페이지의 새 메시지, 최근 최대 8턴의 대화 및 페르소나 설정을 선택한 서비스의 개인정보 및 과금 규칙에 따라 보내는 것을 허용합니다.
我确认范例不含私人信息，可以用于其他已授权聊天|我確認範例不含私人資訊，可用於其他授權聊天|I confirm this example contains no private information and may be used in other authorized chats|この例に個人情報は含まれず、ほかの許可済み会話でも使用できることを確認します|이 예시에 개인 정보가 없으며 다른 허용된 채팅에서도 사용할 수 있음을 확인합니다
`;
const catalog=Object.create(null);
const accountMentionRows=[
 [
  "真正 @ 当前微信账号、叫已分配的人格名，或本群开启概率接话",
  "真正 @ 目前微信帳號、呼叫已分配的人格名，或本群開啟機率接話",
  "A real @ of the signed-in WeChat account, the assigned persona name, or this group’s random replies",
  "現在ログイン中の微信アカウントへの正式な @、割り当てた人格名、またはグループの確率返信",
  "현재 로그인한 WeChat 계정의 실제 @, 지정된 페르소나 이름 또는 그룹 확률 답장"
 ],
 [
  "真正 @ 指微信成员列表选中的当前账号，不按昵称或手打 @文字判断。",
  "真正 @ 是指從微信成員清單選中目前帳號，不按暱稱或手打 @文字判斷。",
  "A real @ selects the current account from WeChat’s member list; it is not inferred from nicknames or typed @ text.",
  "正式な @ は微信のメンバー一覧で現在のアカウントを選ぶ操作です。表示名や手入力の @ では判定しません。",
  "실제 @는 WeChat 멤버 목록에서 현재 계정을 선택한 경우입니다. 닉네임이나 직접 입력한 @ 문구로 판단하지 않습니다."
 ],
 [
  "在微信输入 @ 后，从群成员列表选中当前登录的机器人账号。按账号 ID 判断，改昵称也有效；手打 @文字、@其他人或@所有人均不算。叫已分配的人格名和本群概率接话是独立触发方式。",
  "在微信輸入 @ 後，從群成員清單選中目前登入的機器人帳號。按帳號 ID 判斷，改暱稱也有效；手打 @文字、@其他人或@所有人均不算。呼叫已分配的人格名和本群機率接話是獨立觸發方式。",
  "Type @ in WeChat and select the signed-in bot account from the group member list. Recognition uses the account ID, so renaming works. Typed @ text, mentions of other members and @all do not count. Persona-name calls and this group’s random replies are separate triggers.",
  "微信で @ を入力し、グループのメンバー一覧からログイン中のボットを選んでください。アカウント ID で判定するため、表示名を変更しても有効です。手入力の @、他人への @、全員への @ は対象外です。人格名の呼びかけと確率返信は別の条件です。",
  "WeChat에서 @를 입력하고 그룹 멤버 목록에서 로그인한 봇 계정을 선택하세요. 계정 ID로 확인하므로 닉네임을 바꿔도 유효합니다. 직접 입력한 @ 문구, 다른 사람 또는 전체 멘션은 해당하지 않습니다. 페르소나 이름 호출과 그룹 확률 답장은 별도 조건입니다."
 ],
 [
  "微信实聊按真正 @ 当前账号、叫人格名字和本群概率设置触发。",
  "微信實際聊天按真正 @ 目前帳號、呼叫人格名和本群機率設定觸發。",
  "Live chats use real @ mentions of the current account, persona-name calls and this group’s random-reply settings.",
  "実際の会話では現在のアカウントへの正式な @、人格名、グループの確率設定で反応します。",
  "실제 채팅은 현재 계정의 실제 @, 페르소나 이름 호출 및 그룹 확률 설정에 따라 반응합니다."
 ],
 [
  "群聊：真正 @ 当前账号；叫人格名和本群概率另行触发。",
  "群聊：真正 @ 目前帳號；人格名和本群機率另行觸發。",
  "Groups: real @ mentions of this account; persona names and random replies trigger separately.",
  "グループ：現在のアカウントへの正式な @。人格名と確率返信は別条件です。",
  "그룹: 현재 계정에 실제 @. 페르소나 이름과 확률 답장은 별도 조건입니다."
 ]
];
for(const line of (rows.trim()+'\n'+more.trim()+'\n'+connection.trim()+'\n'+"人格提示词|人格提示詞|Persona prompt|人格プロンプト|인격 프롬프트\n回复规则提示词|回覆規則提示詞|Reply rules prompt|返信ルールのプロンプト|답장 규칙 프롬프트\n身份、经历、性格和关系。|身分、經歷、性格和關係。|Identity, background, personality and relationships.|身元、経歴、性格、人間関係。|정체성, 배경, 성격과 관계.\n开发者识别、隐私、长度、标点和回复方式。|開發者識別、隱私、長度、標點和回覆方式。|Developer identification, privacy, length, punctuation and response style.|開発者の識別、プライバシー、長さ、句読点、返信方法。|개발자 식별, 개인정보, 길이, 문장 부호와 답장 방식.\n载入此人格原稿|載入此人格原稿|Load original prompts|元のプロンプトを読み込む|원본 프롬프트 불러오기").split('\n')){const [cn,tw,en,ja,ko]=line.split('|');if(!ko)throw Error('Incomplete UI translation: '+cn);catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en.replace(/Color/g,'Colour').replace(/color/g,'colour').replace(/organize/g,'organise').replace(/Organize/g,'Organise').replace(/organization/g,'organisation').replace(/authorized/g,'authorised').replace(/Authorized/g,'Authorised').replace(/authorization/g,'authorisation').replace(/Authorization/g,'Authorisation').replace(/Authorize/g,'Authorise').replace(/Canceled/g,'Cancelled'),'ja-JP':ja,'ko-KR':ko};}
for(const [cn,tw,en,ja,ko] of [
 ['人格与默认回复语言','人格與預設回覆語言','Persona and default reply language','人格と既定の返信言語','인격 및 기본 답장 언어'],
 ['默认回复语言','預設回覆語言','Default reply language','既定の返信言語','기본 답장 언어'],
 ['保存语言','儲存語言','Save language','言語を保存','언어 저장'],
 ['已保存默认回复语言','已儲存預設回覆語言','Default reply language saved','既定の返信言語を保存しました','기본 답장 언어를 저장했습니다'],
 ['通用回复规则','通用回覆規則','Shared reply rules','共通の返信ルール','공통 답장 규칙'],
 ['保存通用规则','儲存通用規則','Save shared rules','共通ルールを保存','공통 규칙 저장'],
 ['所有人格共用。保存后，下一次试聊和微信回复会使用新规则。','所有人格共用。儲存後，下次試聊和微信回覆將使用新規則。','Shared by all personas. Changes apply to the next test chat and WeChat reply.','全人格で共用します。保存すると次のテストチャットとWeChatの返信に反映されます。','모든 인격에 공통으로 적용됩니다. 저장하면 다음 테스트 채팅 및 위챗 답장에 반영됩니다.'],
 ['通用回复规则已保存','通用回覆規則已儲存','Shared reply rules saved','共通ルールを保存しました','공통 답장 규칙을 저장했습니다']
])catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en,'ja-JP':ja,'ko-KR':ko};
for(const [cn,tw,en,ja,ko] of accountMentionRows)catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en,'ja-JP':ja,'ko-KR':ko};
for(const [cn,tw,en,ja,ko] of [
 ['界面模式','介面模式','Interface mode','表示モード','화면 모드'],
 ['简洁模式','簡潔模式','Simple mode','シンプルモード','간단 모드'],
 ['专业模式','專業模式','Professional mode','詳細モード','전문가 모드'],
 ['隐藏辅助说明，让界面更清爽','隱藏輔助說明，讓介面更清爽','Hide supporting descriptions for a cleaner view','補足説明を隠して、すっきり表示','보조 설명을 숨겨 화면을 간결하게 표시'],
 ['保留全部说明与详细信息','保留全部說明與詳細資訊','Keep all descriptions and details','すべての説明と詳細を表示','모든 설명과 세부 정보 표시']
])catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en,'ja-JP':ja,'ko-KR':ko};
// Current connection guidance and compact status labels.
for(const [cn,tw,en,ja,ko] of [
 [
  "微信接入 → 微信后端",
  "微信接入 → 微信後端",
  "WeChat connection → Backend",
  "WeChat 接続 → バックエンド",
  "위챗 연결 → 백엔드"
 ],
 [
  "在 WeAL 与 WeRC 按钮间选择后端，两套连接配置分别保存。先在目标后端连接微信，再切换；检查失败会保留原选择。Alpha 兼容性检查位于“其他后端”。",
  "使用 WeAL 與 WeRC 按鈕選擇後端，兩套連線設定分別儲存。先在目標後端連接微信，再切換；檢查失敗會保留原選擇。Alpha 相容性檢查位於「其他後端」。",
  "Choose WeAL or WeRC. Each connection is saved separately. Connect WeChat in the target backend first; a failed check keeps the current choice. Alpha compatibility is under Other backends.",
  "WeAL または WeRC を選択します。接続設定は個別に保存されます。先に切替先で WeChat に接続してください。確認に失敗した場合は現在の選択を維持します。Alpha の互換性確認は「その他のバックエンド」にあります。",
  "WeAL 또는 WeRC를 선택합니다. 연결 설정은 각각 저장됩니다. 대상 백엔드에서 먼저 위챗에 연결하세요. 확인에 실패하면 현재 선택을 유지합니다. Alpha 호환성 확인은 기타 백엔드에 있습니다."
 ],
 [
  "其他后端",
  "其他後端",
  "Other backends",
  "その他のバックエンド",
  "기타 백엔드"
 ],
 [
  "请求超时",
  "請求逾時",
  "Request timed out",
  "リクエストがタイムアウト",
  "요청 시간 초과"
 ],
 [
  "响应格式不兼容",
  "回應格式不相容",
  "Incompatible response format",
  "応答形式に非対応",
  "응답 형식이 호환되지 않음"
 ],
 [
  "网络连接失败",
  "網路連線失敗",
  "Network connection failed",
  "ネットワーク接続に失敗",
  "네트워크 연결 실패"
 ],
 [
  "密钥或授权被拒绝",
  "金鑰或授權遭拒",
  "Key or authorization rejected",
  "キーまたは認証が拒否されました",
  "키 또는 인증이 거부됨"
 ],
 [
  "余额或额度不足",
  "餘額或額度不足",
  "Insufficient balance or quota",
  "残高または利用枠が不足",
  "잔액 또는 할당량 부족"
 ],
 [
  "请求限流",
  "請求限流",
  "Rate limit reached",
  "リクエスト数の上限に到達",
  "요청 한도 도달"
 ],
 [
  "服务暂不可用",
  "服務暫不可用",
  "Service temporarily unavailable",
  "サービスは一時的に利用できません",
  "서비스를 일시적으로 사용할 수 없음"
 ],
 [
  "响应过大",
  "回應過大",
  "Response too large",
  "応答サイズが上限を超過",
  "응답 크기 초과"
 ],
 [
  "接口要求跳转",
  "介面要求重新導向",
  "Endpoint requested a redirect",
  "接続先がリダイレクトを要求",
  "연결 주소가 리디렉션을 요청함"
 ],
 [
  "模型未返回正文",
  "模型未回傳正文",
  "Model returned no text",
  "モデルから本文が返されませんでした",
  "모델이 본문을 반환하지 않음"
 ],
 [
  "输入上下文超出预算",
  "輸入上下文超出預算",
  "Input context exceeds the budget",
  "入力コンテキストが予算を超過",
  "입력 문맥이 예산을 초과함"
 ],
 [
  "本次请求额度已用完",
  "本次請求額度已用完",
  "Request budget exhausted",
  "今回のリクエスト予算を消費",
  "이번 요청 예산 소진"
 ],
 [
  "请求已取消",
  "請求已取消",
  "Request cancelled",
  "リクエストをキャンセルしました",
  "요청 취소됨"
 ],
 [
  "请求处理失败",
  "請求處理失敗",
  "Request processing failed",
  "リクエスト処理に失敗",
  "요청 처리 실패"
 ],
 [
  "请求未完成",
  "請求未完成",
  "Request incomplete",
  "リクエストが未完了",
  "요청 미완료"
 ],
 [
  "模型快捷切换",
  "模型快速切換",
  "Quick model switch",
  "モデルのクイック切替",
  "모델 빠른 전환"
 ],
 [
  "已保存的模型连接",
  "雙模型快速切換",
  "Switch saved models",
  "保存済みモデルの切替",
  "저장된 모델 전환"
 ],
 [
  "工作台 → 模型快捷切换",
  "工作台 → 模型快速切換",
  "Dashboard → Quick model switch",
  "ダッシュボード → モデルのクイック切替",
  "대시보드 → 모델 빠른 전환"
 ],
 [
  "当前使用",
  "目前使用",
  "In use",
  "使用中",
  "사용 중"
 ],
 [
  "切换",
  "切換",
  "Switch",
  "切り替え",
  "전환"
 ],
 [
  "尚未保存",
  "尚未儲存",
  "Not saved",
  "未保存",
  "저장되지 않음"
 ],
 [
  "选择已保存的模型连接。密钥在本机加密保存。",
  "選擇已儲存的模型連線。金鑰在本機加密保存。",
  "Choose a saved model connection. Keys are encrypted on this device.",
  "保存した接続を選択します。キーはこの端末で暗号化されます。",
  "저장한 모델 연결을 선택하세요. 키는 이 기기에서 암호화됩니다."
],
 [
  "切换会取消尚未完成的生成并短暂重连，人设与聊天记忆保留。不会自动换模型。更换某套 Key 时，先切到它，再到 AI 连接设置保存。",
  "切換會取消尚未完成的生成並短暫重新連線，保留人設與聊天記憶。不會自動換模型。更換 Key 時，先切到該模型，再到 AI 連線設定儲存。",
  "Switching cancels unfinished generation and briefly reconnects. Personas and memories are kept. Models never switch automatically. To replace a key, select its model, then save it in AI connection settings.",
  "切替時は未完了の生成を中止して再接続します。人格と記憶は保持し、自動では切り替えません。キーを変更する場合は対象のモデルを選び、AI 接続設定で保存してください。",
  "전환하면 미완료 생성을 취소하고 잠시 재연결합니다. 인격과 기억은 유지되며 모델을 자동 전환하지 않습니다. 키를 바꾸려면 해당 모델로 전환한 뒤 AI 연결 설정에서 저장하세요."
 ],
 [
  "在工作台切换自己保存的模型连接。手动切换后，温迪会尝试恢复之前开启的监听。",
  "在工作台切換已儲存的模型連線，切換後嘗試恢復接收。",
  "Switch saved connections on the dashboard. Listening resumes if it was active.",
  "保存した接続を切り替えます。受信中の場合は再開を試みます。",
  "대시보드에서 저장한 모델 연결을 바꿉니다. 수신 중이었다면 재개를 시도합니다."
],
 [
  "已启用的素材可用“发图：名称或标签”请求发送。原生 GIF 表情需当前后端支持。",
  "已啟用的素材可用「发图：名稱或標籤」要求傳送。原生 GIF 表情需目前後端支援。",
  "Request enabled media with “发图: name or tag”. Native GIF stickers require backend support.",
  "有効な素材は「发图：名前やタグ」で送信できます。GIF スタンプにはバックエンドの対応が必要です。",
  "활성 소재는 “发图: 이름 또는 태그”로 요청할 수 있습니다. GIF 스티커는 백엔드 지원이 필요합니다."
 ],
 [
  "正在读取连接状态",
  "正在讀取連線狀態",
  "Reading connection status",
  "接続状態を確認中",
  "연결 상태 확인 중"
 ]
])catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en,'ja-JP':ja,'ko-KR':ko};
for(const [cn,tw,en,ja,ko] of [
 ['回复正文校验未通过','回覆正文驗證未通過','Reply text validation failed','返信本文の検証に失敗','답변 본문 검증 실패'],
 ['回复审核结果无法读取','無法讀取回覆審核結果','Reply review result is invalid','返信チェック結果を読み取れません','답변 검토 결과를 읽을 수 없음'],
 ['本条处理预算已用完','本則處理預算已用完','Reply processing budget reached','この返信の処理上限に到達','이 답변의 처리 한도 도달'],
 ['回复审核超时','回覆審核逾時','Reply review timed out','返信チェックがタイムアウト','답변 검토 시간 초과'],
 ['回复包含缺少依据的当前状态','回覆包含缺乏依據的目前狀態','Reply assumes an unsupported current situation','現在の状況に根拠のない推測があります','현재 상황에 대한 근거 없는 추측 포함'],
 ['回复包含不必要的追问','回覆包含不必要的追問','Reply contains an unnecessary follow-up question','返信に不要な追加質問があります','답변에 불필요한 추가 질문 포함'],
 ['回复审核结论不一致','回覆審核結論不一致','Reply review is inconsistent','返信チェックの判定が不整合','답변 검토 결과 불일치'],
 ['回复草稿未通过质量复核','回覆草稿未通過品質複核','Draft reply did not pass quality review','返信案が品質チェックを通過しませんでした','답변 초안이 품질 검토를 통과하지 못함']
])catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en,'ja-JP':ja,'ko-KR':ko};

// Expression corpus controls.
for(const [cn,tw,en,ja,ko] of [["语料库","語料庫","Expression corpus","表現コーパス","표현 말뭉치"],["按语境参考表达，核心人设保持独立。","依語境參考表達，核心人設保持獨立。","Use examples in context, keeping personas separate.","文脈に合う表現を参考にし、人格は独立して保ちます。","문맥에 맞는 표현을 참고하며 인격은 독립적으로 유지합니다."],["参考设置","參考設定","Reference settings","参考設定","참고 설정"],["启用语料库","啟用語料庫","Enable corpus","コーパスを有効にする","말뭉치 사용"],["保存即生效，下一次模型请求会读取新设置。","儲存即生效，下次模型請求會讀取新設定。","Changes apply to the next model request.","次のモデルリクエストから反映されます。","다음 모델 요청부터 적용됩니다."],["日常表达","日常表達","Everyday conversation","日常の表現","일상 표현"],["角色风格","角色風格","Character style","キャラクターの話し方","캐릭터 말투"],["我的语料","我的語料","My examples","自分の例文","내 예문"],["语料来源与导入格式","語料來源與匯入格式","Sources and import format","出典とインポート形式","출처 및 가져오기 형식"],["本地检索预览","本機檢索預覽","Local retrieval preview","ローカル検索のプレビュー","로컬 검색 미리 보기"],["输入一句话，查看会参考哪些语料","輸入一句話，查看會參考哪些語料","Enter a message to preview matching examples","メッセージを入力して参考例を確認","메시지를 입력하여 참고 예문 확인"],["查看参考内容","查看參考內容","Preview references","参考内容を確認","참고 내용 보기"],["只检索本机语料，不调用模型，不发微信。","只檢索本機語料，不呼叫模型，不發微信。","Searches local examples only. No model request or WeChat message.","ローカル検索のみ。モデル呼出しやWeChat送信は行いません。","로컬 예문만 검색합니다. 모델 요청이나 위챗 전송은 없습니다."],["确认导入预览","確認匯入預覽","Confirm import preview","インポートの確認","가져오기 미리 보기 확인"],["这里最多显示前 30 条，确认会导入全部新增内容。","這裡最多顯示前 30 筆，確認會匯入全部新增內容。","Shows the first 30 entries. Confirmation imports all new entries.","先頭30件を表示。確認すると新規の全件を取り込みます。","처음 30개를 표시합니다. 확인하면 새 항목을 모두 가져옵니다."],["确认导入停用草稿","確認匯入停用草稿","Import as inactive drafts","無効な下書きとして取り込む","비활성 초안으로 가져오기"],["修改语料","修改語料","Edit example","例文を編集","예문 편집"],["添加语料","新增語料","Add example","例文を追加","예문 추가"],["语料名称","語料名稱","Example title","例文の名前","예문 이름"],["语料类型","語料類型","Example type","例文の種類","예문 유형"],["例如：轻松地打招呼","例如：輕鬆地打招呼","For example: a casual greeting","例：気軽な挨拶","예: 가벼운 인사"],["期望的回复","期望的回覆","Preferred reply","望ましい返答","원하는 답변"],["启用这条语料","啟用這筆語料","Enable this example","この例文を有効にする","이 예문 사용"],["保存语料","儲存語料","Save example","例文を保存","예문 저장"],["全部语料","全部語料","All examples","すべての例文","전체 예문"],["搜索语料","搜尋語料","Search examples","例文を検索","예문 검색"],["全部来源","全部來源","All sources","すべての出典","모든 출처"],["真人对话","真人對話","Human dialogue","人間同士の対話","사람 간 대화"],["原创日常示范","原創日常示範","Original everyday examples","オリジナルの日常例文","직접 작성한 일상 예문"],["导出我的语料","匯出我的語料","Export my examples","自分の例文をエクスポート","내 예문 내보내기"],["导入 TXT / JSON","匯入 TXT / JSON","Import TXT / JSON","TXT / JSON をインポート","TXT / JSON 가져오기"],["复制后修改","複製後修改","Copy and edit","複製して編集","복사 후 편집"],["显示更多","顯示更多","Show more","さらに表示","더 보기"],["没有符合条件的语料","沒有符合條件的語料","No matching examples","該当する例文はありません","일치하는 예문이 없습니다"],["正在读取语料库…","正在讀取語料庫…","Loading corpus…","コーパスを読み込み中…","말뭉치 불러오는 중…"],["读取失败，参考已停用。原文件保留。","讀取失敗，參考已停用。原檔案保留。","Could not load examples. References are disabled; the file is preserved.","読込失敗。参照を停止し、元ファイルは保持しています。","불러오기 실패. 참고를 중지하고 원본 파일은 보존합니다."],["重新读取","重新讀取","Reload","再読込","다시 불러오기"],["允许将测试问题、人设与选中的语料发送到当前模型","允許將測試問題、人設與選中的語料傳送到目前模型","Allow sending the test question, persona and selected examples to the current model","テスト質問、人格設定、選択した例文を現在のモデルに送信する","테스트 질문, 인격 설정 및 선택한 예문을 현재 모델에 전송 허용"],["我确认语料不含私人信息，可用于本人格的其他授权聊天","我確認語料不含私人資訊，可用於本人格的其他授權聊天","I confirm this example has no private information and can be used in other authorized chats for this persona","個人情報を含まず、この人格の他の許可済みチャットで利用できる例文です","개인 정보가 없으며 이 인격의 다른 허용된 채팅에 사용할 수 있음을 확인합니다"],["不勾选启用可先保存草稿，无需修改原人设。","不勾選啟用可先儲存草稿，無需修改原人設。","Leave disabled to save a draft. No persona edits are needed.","無効のまま下書きを保存できます。人格設定の変更は不要です。","비활성 상태로 초안을 저장할 수 있습니다. 인격 수정은 필요 없습니다."],["日常优先，单次最多参考 4 段日常与 1 段角色示例，总正文不超过 1400 字符；没有相关内容就不加入。参考内容会随消息发给当前模型，本地检索不额外调用模型。关闭后不再附加语料，独立的表达习惯学习保持原设置。","日常優先，每次最多參考 4 段日常與 1 段角色範例，共不超過 1400 字元；無相關內容就不加入。參考隨訊息傳給目前模型，本機檢索不額外呼叫模型。關閉後不附加語料，表達習慣學習維持原設定。","Everyday examples take priority: up to four everyday and one character example, within 1,400 characters. Unrelated examples are omitted. Selected examples go to the current model with your message; local retrieval adds no model call. Disabling the corpus leaves the separate style-learning setting unchanged.","日常例を優先し、日常4件と役柄1件、計1400文字以内を参考にします。無関係な例は追加しません。参考例はメッセージと共にモデルへ送信しますが、検索に追加呼出しは不要です。無効化しても別の表現習慣学習設定は変わりません。","일상 예문을 우선하여 일상 4개와 캐릭터 1개를 총 1,400자 이내로 참고합니다. 관련 없는 예문은 제외합니다. 참고 예문은 메시지와 함께 모델에 전송되며 로컬 검색에는 추가 모델 호출이 없습니다. 사용 중지 시 별도의 표현 습관 학습 설정은 유지됩니다."],["生成两份独立回答，分别不参考语料和按当前开关参考语料。使用当前模型，可能有审核、工具和重试请求，按实际用量计费。不发微信，不写入聊天记忆；模型存在随机性，对照不是效果保证。","產生兩份獨立回答，分別不參考語料和依目前開關參考語料。使用目前模型，可能包含審核、工具及重試請求，依實際用量計費。不發微信、不寫入聊天記憶；模型具隨機性，對照不保證效果。","Generates two independent replies: one without examples, one using the current corpus settings. Review, tool and retry calls may incur usage charges. Nothing is sent to WeChat or saved to chat memory. Random variation means this is not a guarantee of improvement.","例文なしと現在のコーパス設定で、独立した返答を生成します。審査・ツール・再試行の呼出しも従量課金される場合があります。WeChatへの送信や会話記憶への保存はしません。ランダム性があり改善を保証する比較ではありません。","예문 없이 한 번, 현재 말뭉치 설정으로 한 번 독립적인 답변을 생성합니다. 검토, 도구 및 재시도 호출도 사용량 요금이 발생할 수 있습니다. 위챗 전송이나 채팅 기억 저장은 하지 않습니다. 무작위성이 있으므로 개선을 보장하는 비교는 아닙니다."]])catalog[cn]={"zh-TW":tw,"en-US":en,"en-GB":en.replace(/authorized/g,"authorised"),"ja-JP":ja,"ko-KR":ko};
catalog['首次设置']={'zh-TW':'首次設定','en-US':'Getting started','en-GB':'Getting started','ja-JP':'初期設定','ko-KR':'초기 설정'};
for(const [cn,tw,en,ja,ko] of [
 ['查看原文出处','查看原文出處','View original source','原文の出典を見る','원문 출처 보기'],
 ['移除原数据逐字分词空格，保留措辞与标点','移除原資料逐字分詞空格，保留措辭與標點','Character-tokenization spaces removed; wording and punctuation preserved','文字単位の区切り空白のみ除去。表現と句読点は原文のまま','글자 단위 분리 공백만 제거하고 표현과 문장 부호는 원문 유지'],
 ['内置语料来自 LCCC 的真人社交对话，按数据集标注保留 MIT 授权。这里只还原逐字分词空格，没有让模型代写或润色回复。每条可查看来源索引；私人聊天原文没有混入内置库。','內置語料來自 LCCC 的真人社交對話，依資料集標註保留 MIT 授權。僅還原逐字分詞空格，沒有由模型代寫或潤飾回覆。每條可查看來源索引；私人聊天原文沒有混入內置庫。','Built-in examples are human social conversations from LCCC, retaining its stated MIT license. Only character-tokenization spaces were removed; replies were not generated or polished by a model. Each example has a source index. Private chats are not included.','内蔵例は LCCC の人間同士の会話で、データセット記載の MIT ライセンスを保持しています。文字の区切り空白のみ除去し、モデルによる作文や推敲は行っていません。各例に出典の位置があります。私的な会話は含まれません。','내장 예문은 MIT 라이선스가 표기된 LCCC의 실제 사람 간 대화입니다. 글자 분리 공백만 제거했으며 모델로 답변을 작성하거나 다듬지 않았습니다. 각 예문에 출처 위치가 있으며 개인 채팅은 포함하지 않습니다.'],
 ['参考的是说话节奏，不是事实或固定答案。人物经历、时间、偏好与笑话不能照搬；当前聊天和人格规则优先。','參考的是說話節奏，不是事實或固定答案。人物經歷、時間、偏好與笑話不能照搬；目前聊天和人格規則優先。','Examples guide conversational rhythm, not facts or fixed answers. Do not copy experiences, dates, preferences or jokes. The current conversation and persona rules take priority.','話すリズムの参考であり、事実や固定回答ではありません。経験・時刻・好み・冗談を流用せず、現在の会話と人格のルールを優先します。','말의 리듬을 참고하는 자료이며 사실이나 정해진 답변이 아닙니다. 경험, 시간, 취향, 농담을 그대로 옮기지 않고 현재 대화와 인격 규칙을 우선합니다.'],
 ['。设置和我的语料按人格独立保存；只供这个人格在已授权聊天中参考。内置语料使用经过筛选的真人对话原文。','。設定和我的語料依人格獨立儲存；僅供此人格在授權聊天中參考。內置語料使用經篩選的真人對話原文。','. Settings and personal examples are separate for each persona and used only in its authorized chats. Built-in examples are selected original human conversations.','。設定と自分の例文は人格ごとに保存し、その人格の許可済みチャットでのみ参照します。内蔵例は選別した人間同士の会話原文です。','. 설정과 내 예문은 인격별로 분리되어 허용된 채팅에서만 참고합니다. 내장 예문은 선별한 실제 사람 간 대화 원문입니다.']
])catalog[cn]={'zh-TW':tw,'en-US':en,'en-GB':en.replace(/authorized/g,'authorised').replace(/license/g,'licence'),'ja-JP':ja,'ko-KR':ko};
const translate=(text,locale)=>locale==='zh-CN'?text:catalog[text]?.[locale]??text;
const api={catalog,translate,locales:['zh-CN','zh-TW','en-US','en-GB','ja-JP','ko-KR']};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else window.WendiLocales=api;
})();
