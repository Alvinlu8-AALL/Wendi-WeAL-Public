// All connection secrets remain in the main process / encrypted local store.
const bridgeTranslations = {
 wxPolicy:['监听和回复哪些好友或群聊，请在温迪中设置。WeAL 提供账号连接和收发接口，只有获准的应用才能调用。','監聽與回覆哪些好友或群聊，請在溫迪中設定。WeAL 提供帳號連線與收發介面。','Choose chats and reply rules in Wendi. WeAL provides the authenticated account transport.','監視対象と返信ルールは温迪で設定します。WeAL は認証付き接続を提供します。','채팅과 응답 규칙은 Wendi에서 설정하세요. WeAL은 인증된 계정 연결을 제공합니다.'],
 wxAccountLink:['确认此账号并连接后台','確認此帳號並連線後台','Confirm account and connect backend','アカウントを確認して接続','계정 확인 및 백엔드 연결'],
 wxReview:['检查已安装的微信','檢查已安裝的微信','Check installed WeChat','インストール済みの WeChat を確認','설치된 위챗 확인'],
 wxLocalOnly:["本机服务供温迪连接。完成微信登录和账号确认后，在温迪管理聊天名单。", "本機服務供溫迪連線。登入並確認微信帳號後，在溫迪管理聊天名單。", "The local service is for Wendi. Sign in and confirm your WeChat account, then manage chats in Wendi.", "ローカルサービスは Wendi 用です。WeChat のログインとチャット許可が別途必要です。", "로컬 서비스는 Wendi용입니다. 위챗 로그인과 채팅 승인이 별도로 필요합니다."],
 wxBound:["微信通道已绑定", "微信通道已綁定", "WeChat channel bound", "WeChat 接続設定済み", "위챗 채널 연결됨"],
 wxSendOff:["未启用发送", "未啟用傳送", "Sending disabled", "送信無効", "전송 꺼짐"],
 wxSendOn:["已允许发送", "已允許傳送", "Sending allowed", "送信許可済み", "전송 허용"],
 wxCount:["本次接收记录", "本次接收記錄", "Records received this session", "今回の受信記録", "현재 세션 수신 기록"],
 wxApi:["温迪连接服务", "溫迪連線服務", "Wendi local service", "Wendi ローカルサービス", "Wendi 로컬 서비스"],
 wxAdvanced:["高级设置与诊断", "進階設定與診斷", "Advanced settings and diagnostics", "詳細設定と診断", "고급 설정 및 진단"],
 wxDetected:["检测到微信", "偵測到微信", "WeChat detected", "WeChat を検出", "위챗 감지됨"],
 wxDisconnected:["微信未连接", "微信未連線", "WeChat disconnected", "WeChat 未接続", "위챗 미연결"],
 wxLogin:["3 / 3　登录并确认账号", "3 / 3　登入並確認帳號", "3 / 3　Sign in and confirm account", "3 / 3　ログインして確認", "3 / 3　로그인 후 계정 확인"],
 wxPrepare:["2 / 3　准备接入副本", "2 / 3　準備接入副本", "2 / 3　Prepare a separate copy", "2 / 3　接続用コピーを準備", "2 / 3　연결용 복사본 준비"],
 wxStart:["1 / 3　选择微信并检查版本", "1 / 3　選擇微信並檢查版本", "1 / 3　Check WeChat", "1 / 3　WeChat を確認", "1 / 3　위챗 확인"],
 bridgeNativeDirectory:['读取本机联系人…','讀取本機聯絡人…','Read local contacts…','ローカル連絡先を取得…','로컬 연락처 읽기…'],
 bridgeNativeDirectoryNote:['仅列出微信已加载的聊天，目录和名称可能不完整或尚未更新。优先显示备注，其次昵称；同名聊天按不同 ID 分别列出。选择后点击“使用所选聊天”。','僅列出微信已載入的聊天，目錄和名稱可能不完整或尚未更新。優先顯示備註，其次暱稱；同名聊天按不同 ID 分別列出。選取後按「使用所選聊天」。','Only chats already loaded by WeChat are listed. Entries and names may be missing or out of date. Remarks take precedence over nicknames; chats with the same name keep separate IDs. Apply your selection below.','WeChat が読み込んだチャットのみ表示します。一覧や名前は不完全、または更新前の場合があります。備考名、ニックネームの順に表示し、同名でも ID ごとに区別します。選択後に適用してください。','위챗에 이미 로드된 대화만 표시합니다. 목록이나 이름이 누락되거나 최신 정보가 아닐 수 있습니다. 메모 이름을 우선 표시하며, 이름이 같아도 ID별로 구분합니다. 아래에서 선택을 적용하세요.'],
 bridgeNativeDirectoryComplete:['已列出微信本机联系人表中的全部可选聊天。优先显示备注，其次昵称；同名聊天按不同 ID 分别列出。选择后点击“使用所选聊天”。','已列出微信本機聯絡人資料表中的所有可選對話。優先顯示備註，其次暱稱；同名對話按不同 ID 分別列出。選取後按「使用所選聊天」。','All selectable chats from the local WeChat contact tables are listed. Remarks take priority over nicknames. Chats sharing a name have separate IDs. Use selected chats to apply your choices.','WeChat のローカル連絡先にある選択可能なチャットをすべて表示しています。備考を表示名より優先し、同名のチャットは ID で区別します。選択後に適用してください。','로컬 위챗 연락처에서 선택할 수 있는 대화를 모두 표시합니다. 메모가 닉네임보다 우선하며 같은 이름의 대화는 ID로 구분합니다. 선택한 뒤 적용하세요.'],
 bridgeProviderDirectory:['读取本机服务的聊天目录…','讀取本機服務的聊天目錄…','Read the local service directory…','ローカルサービスからチャット一覧を取得…','로컬 서비스 대화 목록 읽기…'],
 bridgeProviderDirectoryComplete:['本机服务报告已列出它可提供的全部聊天。','本機服務回報已列出它可提供的全部聊天。','The local service reports that all chats it provides are listed.','ローカルサービスが提供可能なチャットをすべて返したと報告しました。','로컬 서비스가 제공 가능한 대화를 모두 반환했다고 보고했습니다.'],
 bridgeProviderDirectoryPartial:['本机服务报告这份目录不完整。','本機服務回報這份目錄不完整。','The local service reports that this directory is incomplete.','ローカルサービスが一覧は一部のみだと報告しました。','로컬 서비스가 이 목록이 일부만 포함한다고 보고했습니다.'],
 bridgeProviderDirectoryNote:['点“使用所选聊天”可将本次连接的新消息收发和取件限制在勾选的聊天。已保存的记录仍按账号查看。','按「使用所選聊天」可將本次連線的新訊息收發和取件限制在勾選的聊天。已儲存的記錄仍按帳號查看。','Use selected chats to limit new messages, replies and attachment reads to those conversations. Saved history remains available for the account.','「選択したチャットを使用」で、新着の受信、返信、添付ファイルの取得を選択したチャットに限定できます。保存済みの履歴はアカウントごとに確認できます。','선택한 대화 사용을 누르면 새 메시지 수신, 답장, 첨부 파일 읽기가 선택한 대화로 제한됩니다. 저장된 대화 기록은 계정별로 확인할 수 있습니다.'],
 bridgeProviderContactEmpty:['没有匹配的聊天。','沒有符合的聊天。','No matching chats.','一致するチャットがありません。','일치하는 대화가 없습니다.'],
 bridgeProviderSelectionApplied:['已限制收发的聊天数','已限制收發的聊天數','Chats allowed on this connection','この接続で許可したチャット数','이 연결에서 허용된 대화 수'],
 bridgeNativeUseContacts:['使用所选聊天','使用所選聊天','Use selected chats','選択したチャットを使用','선택한 대화 사용'],
 bridgeNativeContactSearch:['搜索昵称、备注、微信号或聊天 ID','搜尋暱稱、備註、微信號或聊天 ID','Search nickname, remark, WeChat ID or chat ID','ニックネーム、備考名、WeChat ID、チャット ID で検索','닉네임, 메모 이름, 위챗 ID 또는 대화 ID 검색'],
 bridgeNativeContactNickname:['昵称','暱稱','Nickname','ニックネーム','닉네임'],
 bridgeNativeContactAlias:['微信号','微信號','WeChat ID','WeChat ID','위챗 ID'],
 bridgeNativeContactGroup:['群聊','群聊','Group','グループ','그룹'],
 bridgeNativeContactPrivate:['个人聊天','個人聊天','Personal chat','個人チャット','개인 대화'],
 bridgeNativeContactPrevious:['上一页','上一頁','Previous','前へ','이전'],
 bridgeNativeContactNext:['下一页','下一頁','Next','次へ','다음'],
 bridgeNativeContactSelected:['已勾选','已勾選','Selected','選択済み','선택됨'],
 bridgeNativeContactEmpty:['此页没有聊天。可重新读取目录，或连接前手动填写已知聊天 ID。','此頁沒有聊天，可重新讀取目錄或連線前填入已知 ID。','No chats on this page. Reload the directory, or enter known IDs before connecting.','このページにチャットはありません。再読み込みするか、接続前に既知の ID を入力してください。','이 페이지에 대화가 없습니다. 목록을 다시 읽거나 연결 전에 알려진 ID를 입력하세요.'],
 bridgeNativeRecoveryUnavailable:['接入副本暂不能重新连接：可能仍有其他连接占用，或副本不包含恢复入口。原微信不会被退出。','接入副本暫不能重新連線：可能仍有其他連線佔用，或副本不含恢復入口。不會退出原微信。','Cannot reconnect to the prepared client. Another connection may still own it, or it lacks the recovery component. WeChat will not be quit.','接続用コピーに再接続できません。他の接続が使用中か、復旧機能が含まれていません。WeChat は終了しません。','연결용 복사본에 다시 연결할 수 없습니다. 다른 연결이 사용 중이거나 복구 구성 요소가 없을 수 있습니다. 위챗을 종료하지 않습니다.'],
 bridgeNativeTryAgain:['原生宿主未能完成连接。请重新点击「启动或连接接入副本」，核对账号及聊天范围。','原生宿主未能完成連線。請再按「啟動或連接接入副本」，核對帳號及聊天範圍。','The native host could not connect. Choose Launch or connect prepared client again, then check the account and chat scope.','ネイティブホストが接続できませんでした。接続用コピーを再度起動または接続し、アカウントとチャットの範囲を確認してください。','네이티브 호스트 연결에 실패했습니다. 연결용 복사본 실행 또는 연결을 다시 선택하고 계정과 대화 범위를 확인하세요.'],
 bridgeNativeChats:['允许读取的聊天 ID（可先留空，连接并核对账号后选择）','允許讀取的聊天 ID（可先留空，連線後選取）','Allowed chat IDs (optional now; choose after connecting and checking the account)','読み取りを許可するチャット ID（空欄のまま接続後に選択可能）','읽기를 허용할 대화 ID(비워두고 연결 후 선택 가능)'],
 bridgeNativeChatDraftSaved:['已保存聊天草稿。核对同一账号后会带到确认页。','已儲存聊天草稿。核對同一帳號後會帶到確認頁。','Saved chat selection will appear after verifying the same account.','同じアカウントを確認すると保存したチャットが表示されます。','같은 계정을 확인하면 저장한 대화가 표시됩니다.'],
 bridgeNativeClearChatDraft:['清空已保存聊天','清除已儲存的聊天','Clear saved chats','保存したチャットを消去','저장한 대화 지우기'],
 bridgeNativeChatsRequired:['请填写 1–512 个有效聊天 ID，不能使用昵称或通配符。','請填寫 1–512 個有效聊天 ID，不可使用暱稱或萬用字元。','Enter 1–512 valid chat IDs, not display names or wildcards.','有効なチャット ID を 1〜512 件入力してください。表示名やワイルドカードは使えません。','표시 이름이나 와일드카드가 아닌 유효한 대화 ID를 1–512개 입력하세요.'],
 bridgeNativeClientRunning:['微信正在运行。请自行退出后，再确认启动接入副本。','微信正在執行。請自行退出後，再確認啟動接入副本。','WeChat is running. Quit it yourself before approving the prepared copy launch.','WeChat が起動中です。終了してから接続用コピーの起動を確認してください。','위챗이 실행 중입니다. 직접 종료한 다음 연결용 복사본 실행을 확인하세요.'],
 bridgeNativeCopyOutdated:['接入副本与当前 WeAL 组件不匹配。请重新创建副本。','接入副本與目前 WeAL 元件不符。請重新建立副本。','The prepared copy does not match this WeAL build. Prepare a new copy.','接続用コピーが現在の WeAL と一致しません。コピーを作成し直してください。','연결용 복사본이 현재 WeAL 빌드와 일치하지 않습니다. 새 복사본을 준비하세요.'],
 bridgeNativeRestartRequired:['原生宿主或接入配置需要重新启动。请停止连接，自行退出接入副本，再重启 WeAL。未确认的发送不会自动重试。','原生宿主或接入設定需重新啟動。請停止連線、自行退出接入副本，再重啟 WeAL。未確認的傳送不會自動重試。','Restart is required. Stop the connection, quit the prepared client yourself, then restart WeAL. Unconfirmed sends are not retried.','接続を停止し、接続用コピーを終了してから WeAL を再起動してください。未確認の送信は再試行しません。','연결을 중지하고 연결용 복사본을 직접 종료한 후 WeAL을 다시 시작하세요. 미확인 전송은 재시도하지 않습니다.'],
 bridgeNativeSetupTitle:['官方微信接入配置','官方微信接入設定','Official WeChat setup','公式 WeChat の接続設定','공식 위챗 연결 설정'],
 bridgeNativeChoose:['选择微信应用','選擇微信應用','Choose WeChat app','WeChat アプリを選択','위챗 앱 선택'],
 bridgeNativeReview:['重新核对兼容性','重新核對相容性','Review compatibility','互換性を再確認','호환성 다시 확인'],
 bridgeNativePrepare:['创建独立接入副本…','建立獨立接入副本…','Create separate client copy…','接続用のコピーを作成…','연결용 별도 복사본 생성…'],
 bridgeNativeForget:['清除接入配置','清除接入設定','Clear setup','接続設定を消去','연결 설정 지우기'],
 bridgeNativeTarget:["适配目标为 Apple 芯片微信 4.2.1.96（270688）。需核对安装包。", "適配目標為 Apple 晶片微信 4.2.1.96（270688）。需核對安裝包。", "Target: Apple silicon WeChat 4.2.1.96 (270688). The installation must be checked.", "Apple シリコン版 WeChat 4.2.1.96（270688）が対象です。アプリの確認が必要です。", "Apple Silicon 위챗 4.2.1.96(270688)이 대상입니다. 앱 확인이 필요합니다."],
 bridgeNativeSetupNote:['选择应用只核对磁盘中的版本和组件。创建副本需要再次确认，不会自动启动微信或读取聊天。','選擇應用僅核對磁碟中的版本和元件。建立副本需再次確認，不會自動啟動微信或讀取聊天。','Choosing an app reviews files on disk. Creating a copy requires confirmation and does not start WeChat or read chats.','選択時はディスク上のファイルのみ確認します。コピーの作成には確認が必要です。WeChat の起動やチャットの読み取りは行いません。','앱을 선택하면 디스크의 파일만 확인합니다. 복사본 생성에는 확인이 필요하며 위챗을 실행하거나 채팅을 읽지 않습니다.'],
 bridgeNativePrepared:['独立副本位置。连接状态见下方；清除配置不会删除副本。','獨立副本位置。連線狀態見下方；清除設定不會刪除副本。','Prepared copy location. Connection status is shown below; clearing setup keeps the copy.','接続用コピーの場所です。接続状態は下に表示されます。設定を消去してもコピーは残ります。','연결용 복사본 위치입니다. 연결 상태는 아래에 표시되며 설정을 지워도 복사본은 남습니다.'],
 bridgeNativeReviewRequired:['请先选择微信应用并核对兼容性。','請先選擇微信應用並核對相容性。','Choose WeChat and review compatibility first.','先に WeChat を選択し、互換性を確認してください。','먼저 위챗을 선택하고 호환성을 확인하세요.'],
 bridgeNativePlanFailed:['此应用或随包组件不符合当前适配要求。未修改微信。','此應用或隨附元件不符合目前適配要求。未修改微信。','The app or bundled components do not match this adapter. WeChat was not modified.','アプリまたは同梱コンポーネントが適合しません。WeChat は変更されていません。','앱 또는 번들 구성 요소가 호환되지 않습니다. 위챗은 변경되지 않았습니다.'],
 bridgeNativePrepareFailed:['副本未能完成。请检查可用空间、目标目录及组件；现有应用不会被覆盖。','副本未能完成。請檢查可用空間、目的目錄及元件；現有應用不會被覆寫。','Copy preparation failed. Check free space, destination and components. Existing apps are not overwritten.','コピーの準備に失敗しました。空き容量、保存先、コンポーネントを確認してください。既存アプリは上書きされません。','복사본 준비에 실패했습니다. 여유 공간, 저장 위치 및 구성 요소를 확인하세요. 기존 앱은 덮어쓰지 않습니다.'],
 bridgeNativeArchitecture:['当前原生接入仅适配 Apple 芯片，尚不支持 Intel。','目前原生接入僅適配 Apple 晶片，尚不支援 Intel。','This native adapter currently targets Apple silicon; Intel is not supported.','現在のネイティブ接続は Apple シリコンのみ対象です。Intel は未対応です。','현재 네이티브 연결은 Apple Silicon 전용이며 Intel은 지원되지 않습니다.'],
 bridgeNativeAppPath:['请选择有效的 .app 应用路径。','請選擇有效的 .app 應用路徑。','Choose a valid .app location.','有効な .app の場所を選択してください。','유효한 .app 위치를 선택하세요.'],
 bridgeNativeSettingsRead:['接入配置无法读取，请重新选择微信应用。','接入設定無法讀取，請重新選擇微信應用。','Could not read setup. Choose WeChat again.','設定を読み取れません。WeChat を選択し直してください。','설정을 읽을 수 없습니다. 위챗을 다시 선택하세요.'],
 bridgeNativeSettingsWrite:['接入配置未能保存。若副本已创建，可在所选目录找到；请勿把保存失败当作接入成功。','接入設定未能儲存。若副本已建立，可在所選目錄找到；儲存失敗不代表接入成功。','Could not save setup. A created copy may remain in the chosen folder; this is not a successful connection.','設定を保存できません。作成済みのコピーは選択したフォルダーに残る場合があります。接続は完了していません。','설정을 저장하지 못했습니다. 생성된 복사본은 선택한 폴더에 남아 있을 수 있으며 연결이 완료된 것은 아닙니다.'],
 bridgeSelectDesktopAccount:['从微信账号页选择','從微信帳號頁選擇','Select from WeChat Account settings','WeChat のアカウント設定から選択','위챗 계정 설정에서 선택'],
 bridgeAccountInstructions:['在微信打开「设置 → 账号」，回到 WeAL 选择微信号。连接期间，如果账号页显示其他微信号，WeAL 会停止收发。','在微信開啟「設定 → 帳號」，回到 WeAL 選擇微信號。連線期間，若帳號頁顯示其他微信號，WeAL 會停止收發。','Open Settings → Account in WeChat, then select that ID here. WeAL stops messaging if it sees a different ID on that page during the connection.','WeChat の「設定 → アカウント」を開き、ここで WeChat ID を選択します。接続中にその画面で別の ID を確認すると、WeAL は送受信を停止します。','위챗에서 설정 → 계정을 연 다음 여기에서 위챗 ID를 선택하세요. 연결 중 해당 화면에서 다른 ID가 확인되면 WeAL이 송수신을 중지합니다.'],
 bridgeSelectedAccount:['已选微信号','已選微信號','Selected WeChat ID','選択した WeChat ID','선택한 위챗 ID'],
 bridgeVisibleAccountChanged:['微信账号页显示了其他微信号。WeAL 已断开，请重新选择账号。','微信帳號頁顯示了其他微信號。WeAL 已中斷連線，請重新選擇帳號。','WeChat Account settings showed a different ID. WeAL disconnected. Select the account again.','WeChat のアカウント設定に別の ID が表示されたため、接続を切りました。アカウントを選択し直してください。','위챗 계정 설정에 다른 ID가 표시되어 연결을 끊었습니다. 계정을 다시 선택하세요.'],
 bridgeClearDesktopAccount:['清除选择','清除選擇','Clear selection','選択を解除','선택 해제'],
 bridgeReadAccountFailed:['未能从当前微信账号页读取微信号。请检查设置页面和 WeAL 的辅助功能权限。','未能從目前的微信帳號頁讀取微信號。請檢查設定頁面及 WeAL 的輔助使用權限。','Could not read the WeChat ID. Check the Account settings page and WeAL’s Accessibility permission.','WeChat ID を読み取れません。アカウント設定画面と WeAL のアクセシビリティ権限を確認してください。','위챗 ID를 읽지 못했습니다. 계정 설정 화면과 WeAL의 손쉬운 사용 권한을 확인하세요.'],
 bridgeSelectedMismatch:['消息接口未能核实所选微信号、微信进程和本次登录。','訊息介面未能核實所選微信號、微信程序與本次登入。','The message service could not verify the selected WeChat ID, desktop instance and login session.','選択した WeChat ID、プロセス、ログインをメッセージサービスで確認できませんでした。','메시지 서비스에서 선택한 위챗 ID, 프로세스 및 로그인 세션을 확인하지 못했습니다.'],
 bridgeComparePane:['同时核对微信「设置 → 账号」中显示的微信号。请先打开该页。','同時核對微信「設定 → 帳號」中顯示的微信號。請先開啟該頁。','Also compare the WeChat ID in Settings → Account. Open that page first.','WeChat の「設定 → アカウント」に表示された WeChat ID とも照合する。先にその画面を開いてください。','위챗 설정 → 계정에 표시된 위챗 ID와도 대조합니다. 먼저 해당 화면을 열어 주세요.'],
 bridgePaneUnconfirmed:['未能核对微信号。请检查微信账号设置页、WeAL 的辅助功能权限，以及接口报告的微信号。','未能核對微信號。請檢查微信帳號設定頁、WeAL 的輔助使用權限，以及介面回報的微信號。','Could not match the WeChat ID. Check the Account settings page, WeAL’s Accessibility permission and the ID reported by the service.','WeChat ID を照合できませんでした。アカウント設定画面、WeAL のアクセシビリティ権限、接続先が報告した ID を確認してください。','위챗 ID를 대조하지 못했습니다. 계정 설정 화면, WeAL의 손쉬운 사용 권한, 서비스가 보고한 ID를 확인해 주세요.'],
 bridgePaneMatched:['确认连接时，设置页与接口报告的微信号一致。','確認連線時，設定頁與介面回報的微信號一致。','The WeChat IDs in Account settings and the service matched at confirmation.','接続確認時、アカウント設定と接続先の WeChat ID が一致しました。','연결을 확인할 때 계정 설정과 서비스의 위챗 ID가 일치했습니다.'],
 bridgeNativeUnavailable:['当前微信原会话连接不可用，请检查兼容性和接入副本状态。','目前微信原對話連線無法使用，請檢查相容性與接入副本狀態。','The WeChat conversation connection is unavailable. Check compatibility and the prepared client’s status.','WeChat のチャット接続を利用できません。互換性と接続用コピーの状態を確認してください。','위챗 대화 연결을 사용할 수 없습니다. 호환성과 연결용 복사본 상태를 확인하세요.'],
 bridgeNativeGroupAccessDenied:['macOS 拒绝 WeAL 访问微信共享数据。请检查「系统设置 → 隐私与安全 → 文件与文件夹 → WeAL → 微信共享数据」权限后重试连接。','macOS 拒絕 WeAL 存取微信共享資料。請檢查「系統設定 → 隱私權與安全性 → 檔案與檔案夾 → WeAL → 微信共享資料」權限後重新連線。','macOS denied WeAL access to WeChat shared data. Check System Settings → Privacy & Security → Files & Folders → WeAL → WeChat Shared Data, then retry the connection.','macOS が WeAL による WeChat 共有データへのアクセスを拒否しました。「システム設定 → プライバシーとセキュリティ → ファイルとフォルダ → WeAL → WeChat 共有データ」の権限を確認し、再接続してください。','macOS가 WeAL의 위챗 공유 데이터 접근을 거부했습니다. 시스템 설정 → 개인정보 보호 및 보안 → 파일 및 폴더 → WeAL → 위챗 공유 데이터 권한을 확인한 뒤 다시 연결하세요.'],
 bridgeNativeGroupUnavailable:['接入副本未能提供有效的微信共享目录，连接尚未建立。','接入副本未能提供有效的微信共享目錄，連線尚未建立。','The prepared client did not provide a valid WeChat shared directory. The connection was not established.','接続用コピーから有効な WeChat 共有フォルダを取得できず、接続できませんでした。','연결용 복사본에서 유효한 위챗 공유 폴더를 받지 못해 연결되지 않았습니다.'],
 bridgeNativeGroupEndpointUnavailable:['未能在微信共享目录中建立本机连接端点，连接尚未建立。','未能在微信共享目錄中建立本機連線端點，連線尚未建立。','Could not create a local connection endpoint in the WeChat shared directory. The connection was not established.','WeChat 共有フォルダにローカル接続先を作成できず、接続できませんでした。','위챗 공유 폴더에 로컬 연결 지점을 만들지 못해 연결되지 않았습니다.'],
 bridgeNativeEndpointUnavailable:['未能建立本机连接端点，连接尚未建立。','未能建立本機連線端點，連線尚未建立。','Could not create the local connection endpoint. The connection was not established.','ローカル接続先を作成できず、接続できませんでした。','로컬 연결 지점을 만들지 못해 연결되지 않았습니다.'],
 bridgeNativeCaptureUnavailable:['接入副本的消息组件未完成连接握手，尚不能读取账号或收发消息。','接入副本的訊息元件未完成連線交握，尚無法讀取帳號或收發訊息。','The prepared client’s message component did not complete the handshake. Account verification and messaging are unavailable.','接続用コピーのメッセージコンポーネントとの接続確認が完了せず、アカウント確認と送受信を利用できません。','연결용 복사본의 메시지 구성 요소가 연결 확인을 완료하지 못했습니다. 계정 확인과 송수신을 사용할 수 없습니다.'],
 bridgeNativeProcessUnverified:['未能核实接入副本的当前进程，连接已停止。','未能核實接入副本目前的程序，連線已停止。','Could not verify the prepared client’s current process. The connection stopped.','接続用コピーの現在のプロセスを確認できず、接続を停止しました。','연결용 복사본의 현재 프로세스를 확인하지 못해 연결을 중지했습니다.'],
 bridgeNativeLaunchUnavailable:['未能启动接入副本，连接尚未建立。','未能啟動接入副本，連線尚未建立。','Could not launch the prepared client. The connection was not established.','接続用コピーを起動できず、接続できませんでした。','연결용 복사본을 실행하지 못해 연결되지 않았습니다.'],
 bridgeNativeTitle:['微信原会话','微信原對話','WeChat conversations','WeChat のチャット','위챗 대화'],
 bridgeNativeConnect:['启动或连接微信…','啟動或連接微信…','Launch or connect WeChat…','WeChat を起動・接続…','위챗 실행 또는 연결…'],
 bridgeExternalNote:['已有独立本机消息服务时，可在这里配置。','已有獨立本機訊息服務時，可在這裡設定。','Configure an existing local message service here.','既存のローカルメッセージサービスを設定できます。','기존 로컬 메시지 서비스를 설정할 수 있습니다.'],
 bridgeTitle:['消息接口 · 开发预览','訊息介面 · 開發預覽','Message interface · Development preview','メッセージ接続 · 開発プレビュー','메시지 연결 · 개발 미리보기'],
 bridgeNote:['需要另一个已经可用的本机微信消息服务。本程序目前没有内置适配当前 Mac 微信的底层驱动，填写地址不会自动完成适配。','需要已可用的本機微信訊息服務。目前未內建符合此 Mac 微信的底層驅動。','Requires an already working local WeChat message service. A compatible native Mac WeChat driver is not included. Entering an address does not install one.','動作するローカル WeChat メッセージサービスが必要です。対応するネイティブドライバーは含まれていません。','작동하는 로컬 위챗 메시지 서비스가 필요합니다. 호환되는 네이티브 드라이버는 포함되어 있지 않습니다.'],
 bridgeUrl:['本机接口地址','本機介面位址','Local interface address','ローカル接続先','로컬 연결 주소'],
 bridgeSecret:['访问令牌（保存后不显示）','存取權杖（儲存後不顯示）','Access token (hidden after saving)','アクセストークン（保存後は非表示）','액세스 토큰 (저장 후 숨김)'],
 bridgeSave:['安全保存设置','安全儲存設定','Save securely','安全に保存','안전하게 저장'],
 bridgeConnect:['连接并读取接口账号','連接並讀取介面帳號','Connect and read interface account','接続してアカウントを確認','연결 및 계정 확인'],
 bridgeStop:['断开消息接口','中斷訊息介面','Disconnect interface','接続を解除','연결 해제'],
 bridgeForget:['清除已存连接设置','清除連接設定','Forget saved connection','保存した接続を削除','저장된 연결 삭제'],
 bridgeConfirmLabel:['我确认这是本次要连接的微信账号，允许接收其新消息。','確認這是要連接的微信帳號，允許接收新訊息。','I confirm this is the intended WeChat account and allow receiving new messages.','この WeChat アカウントの新しいメッセージ受信を許可します。','이 위챗 계정의 새 메시지 수신을 허용합니다.'],
 bridgeSendLabel:['允许发送文字和接口支持的引用回复。温迪仍需单独授权。','允許傳送文字和介面支援的引用回覆。溫迪仍須另行授權。','Enable text and any supported quote replies. Wendi still needs its own reply grant.','テキストの送信と対応する引用返信を許可します。温迪には別途返信権限が必要です。','텍스트와 지원되는 인용 답장을 허용합니다. 온디에 별도 권한이 필요합니다.'],
 bridgeScopedSendUnavailable:['此接口只能接收消息。发送时无法核对当前账号。','此介面只能接收訊息。傳送時無法核對目前帳號。','Receive only. This service cannot verify the sending account at submission.','受信のみ利用できます。このサービスは送信時にアカウントを確認できません。','수신만 가능합니다. 이 서비스는 전송 시 계정을 확인할 수 없습니다.'],
 bridgeSendChanged:['发送能力已变更，请重新核对可用的回复方式。','傳送能力已變更，請重新確認可用的回覆方式。','Sending capabilities changed. Review the available reply options.','送信機能が変わりました。利用可能な返信方法をもう一度確認してください。','전송 기능이 변경되었습니다. 가능한 답장 방식을 다시 확인해 주세요.'],
 bridgeQuoteOnlySendLabel:['允许在原会话引用回复。此接口仅支持带引用的发送。','允許在原會話中引用回覆。此介面僅支援引用傳送。','Allow quoted replies in their original chat. Only quoted replies are available.','元のチャットへの引用返信を許可します。引用返信のみ利用できます。','원래 대화에 인용 답장을 허용합니다. 인용 답장만 보낼 수 있습니다.'],
 bridgeBind:['确认账号并绑定','確認帳號並綁定','Confirm and bind account','アカウントを確認して接続','계정 확인 및 연결'],
 bridgeMediaKinds:['可按需读取的来信附件','可按需讀取的來信附件','Incoming attachments available on request','必要時に読み取る受信添付','필요할 때 읽을 수 있는 수신 첨부'],
 bridgeMedia_image:['图片','圖片','Images','画像','이미지'],
 bridgeMedia_file:['文档','文件','Documents','文書','문서'],
 bridgeMedia_emoticon:['表情','表情','Stickers','スタンプ','이모티콘'],
 bridgeMedia_voice:['语音','語音','Voice messages','音声メッセージ','음성 메시지'],
 bridgeMedia_video:['视频','影片','Videos','動画','동영상'],
 bridgeQuoteMediaKinds:['可引用的原消息类型','可引用的原訊息類型','Media eligible for quote replies','引用返信できるメディア','인용 답장이 가능한 미디어'],
 bridgeScope:['可接收文字、群 @ 和文字引用。附件按已确认的类型读取。手机实收仍待验证。','可接收文字、群組 @ 和文字引用。附件依已確認的類型讀取。手機實收仍待驗證。','Receives text, group mentions and text quotes. Attachments are read on request for the confirmed types. Phone delivery is unverified.','テキスト、グループのメンション、テキスト引用を受信します。確認した種類の添付を必要時に取得します。端末への配信は未検証です。','텍스트, 그룹 멘션, 텍스트 인용을 수신합니다. 호환 서비스에서 요청 시 이미지와 문서를 가져올 수 있습니다. 휴대폰 수신은 확인되지 않았습니다.'],
 bridgeQuoteReady:['接口允许提交原生引用。微信里能否跳回原消息仍待验证。','介面允許提交原生引用。微信能否跳回原訊息仍待驗證。','The interface accepts native quote requests. Jumping to the original WeChat message is unverified.','引用返信を要求できます。WeChat で元のメッセージに移動できるかは未検証です。','원본 인용을 요청할 수 있습니다. 위챗에서 원본 메시지로 이동할 수 있는지는 미검증입니다.'],
 bridgeQuoteUnavailable:['当前连接未启用原生引用。','目前連線未啟用原生引用。','Native quotes are disabled for this connection.','この接続では引用返信を利用できません。','이 연결에서는 원본 인용을 사용할 수 없습니다.'],
 bridgeGap:['连接曾中断，部分消息可能遗漏。','連線曾中斷，部分訊息可能遺漏。','The connection was interrupted. Some messages may be missing.','接続が中断しました。一部のメッセージが欠けている可能性があります。','연결이 중단되었습니다. 일부 메시지가 누락되었을 수 있습니다.'],
 bridgeResumeScope:['重开 WeAL 时，只自动恢复本次确认的微信进程、账号和登录。','重新開啟 WeAL 時，只自動恢復本次確認的微信程序、帳號和登入。','Restarting WeAL can reconnect to this confirmed WeChat process, account and login.','WeAL の再起動時は、確認済みの WeChat プロセス、アカウント、ログインに限り再接続します。','WeAL을 다시 열 때 확인된 위챗 프로세스, 계정 및 로그인에만 다시 연결합니다.'],
 bridgeResumeEnabled:['已开启重开 WeAL 后恢复当前连接。','已啟用重新開啟 WeAL 後恢復目前連線。','WeAL will restore this connection after reopening.','WeAL を開き直すと、この接続を復元します。','WeAL을 다시 열면 현재 연결을 복원합니다.'],
 bridgePersonalResumeScope:['重开 WeAL 时可恢复仍在运行、账号和登录都相同的微信副本。','重開 WeAL 時可恢復仍在執行且帳號和登入均相同的微信副本。','Reopening WeAL can restore the running WeChat copy with the same account and login.','WeAL を開き直すと、実行中でアカウントとログインが同じ微信コピーを復元できます。','WeAL을 다시 열면 계정과 로그인이 같은 실행 중인 위챗 복사본에 다시 연결할 수 있습니다.'],
 bridgePersonalResumeEnabled:['已启用重开后恢复同一运行实例。','已啟用重開後恢復同一執行個體。','WeAL is set to restore the same running instance after reopening.','開き直したときに同じ実行中のインスタンスを復元します。','다시 열 때 동일한 실행 중 인스턴스 복원이 켜져 있습니다.'],
 bridgeResumeUnavailable:['当前连接还不能自动恢复。','目前連線尚無法自動恢復。','Automatic reconnection is unavailable for this connection.','この接続は自動復元できません。','현재 연결은 자동으로 복원할 수 없습니다.'],
 bridgeSentTextConsent:['把本次连接范围内的本人发件文字保存到 WeAL 消息页，仅供你查看。','將本次連線範圍內自己傳送的文字存到 WeAL 訊息頁，僅供你查看。','Save your sent text from this connection in WeAL history for your own viewing.','この接続の範囲で自分が送信したテキストを、閲覧用に WeAL の履歴へ保存します。','이 연결 범위에서 내가 보낸 텍스트를 개인 확인용으로 WeAL 기록에 저장합니다.'],
 bridgeSentMessagesConsent:['同步本人发件记录：把已选聊天中观察到的本人文字和非文字记录保存到 WeAL，不下载附件，不触发温迪回复。','同步本人發件記錄：將所選對話中觀察到的本人文字與非文字記錄存到 WeAL，不下載附件、不觸發溫迪回覆。','Sync my sent-message history from selected chats. Store observed text and media records without downloading attachments or triggering Wendi replies.','選択したチャットで観測した自分の送信記録を同期します。添付を取得せず、温迪の返信も起動しません。','선택한 대화에서 관찰한 내 발신 기록을 동기화합니다. 첨부 파일을 받거나 온디의 답장을 실행하지 않습니다.'],
 bridgeSentMessagesActive:['已开启本人发件记录同步。','已啟用本人發件記錄同步。','Sent-message history sync is enabled.','自分の送信記録の同期が有効です。','내 발신 기록 동기화가 켜져 있습니다.'],
 bridgeSentTextActive:['已开启本人发件文字同步。','已啟用本人發件文字同步。','Sent-text syncing is enabled.','送信テキストの同期が有効です。','보낸 텍스트 동기화가 켜져 있습니다.'],
 bridgeHistoryConsent:['重连后，将近期会话中断线期间的收发文字补到 WeAL 消息页（最多 5 分钟，温迪不会回复这些记录）。','重新連線後，將近期對話中斷線期間的收發文字補到 WeAL 訊息頁（最多 5 分鐘，溫迪不會回覆這些記錄）。','After reconnecting, recover up to five minutes of sent and received text from recent chats in WeAL history. Wendi will not reply to these records.','再接続後、最近のチャットの送受信テキストを最大5分間、WeAL の履歴に補います。温迪はこれらの記録に返信しません。','다시 연결하면 최근 대화에서 주고받은 텍스트를 최대 5분까지 WeAL 기록에 복구합니다. 온디는 이 기록에 답장하지 않습니다.'],
 bridgeCapturedHistoryConsent:['同一登录在 5 分钟内重连时，将 WeAL 已收到但尚未保存的文字恢复到消息页。温迪不会回复这些记录。','同一登入在 5 分鐘內重新連線時，將 WeAL 已收到但尚未儲存的文字復原到訊息頁。溫迪不會回覆這些記錄。','If the same login reconnects within five minutes, show text WeAL already received but had yet to save. Wendi will not reply to these records.','同じログインが5分以内に再接続したとき、WeAL が受信済みで未保存のテキストを復元します。温迪はこれらの記録に返信しません。','같은 로그인으로 5분 이내에 다시 연결되면 WeAL이 이미 받았지만 저장하지 못한 텍스트를 복구합니다. 온디는 이 기록에 답장하지 않습니다.'],
 bridgeRecoverMessagesConsent:['补入所选聊天在本机微信中可用的历史记录，之后持续补读。记录不触发温迪回复；已授权读取消息的 Bot 可读取这些补读记录。','補入所選對話在本機微信中可用的歷史紀錄，之後持續補讀。紀錄不觸發溫迪回覆；已授權讀取訊息的 Bot 可讀取這些紀錄。','Recover available local history from selected chats and keep checking for records. Recovery never triggers Wendi replies; Bots already authorised to read messages can read the recovered records.','選択したチャットのローカル履歴を取得し、継続して補完します。温迪は返信しません。メッセージの読み取りを許可した Bot は補完された履歴を読めます。','선택한 대화의 기기에 저장된 기록을 가져오고 계속 확인합니다. 온디는 이에 답장하지 않으며 메시지 읽기가 허용된 Bot은 복구 기록을 읽을 수 있습니다.'],
 bridgeRecoveredCount:['已补入 {count} 条记录；本机历史可能不完整。','已補入 {count} 條紀錄；本機歷史可能不完整。','Recovered {count} records. Local history may be incomplete.','{count} 件を補完しました。ローカル履歴に欠落がある場合があります。','{count}개 기록을 복구했습니다. 기기 기록이 불완전할 수 있습니다.'],
 bridgeRecoveredUnavailable:['本次补读暂不可用，将在连接有效时重试；已保存记录仍保留。','此次補讀暫不可用，連線有效時會重試；已儲存紀錄仍保留。','Recovery is temporarily unavailable and will retry while connected. Saved records remain available.','履歴を取得できません。接続中に再試行します。保存済みの記録は保持されます。','기록을 일시적으로 가져올 수 없습니다. 연결된 동안 재시도하며 저장된 기록은 유지됩니다.'],
 bridgeNativeHistoryConsent:['同一登录重连后，恢复已收到的文字，并尝试补读已选聊天最多 5 分钟的收发文字。记录仅显示在 WeAL，温迪不会回复。','同一登入重連後，復原已收到的文字，並嘗試補讀所選對話最多 5 分鐘的收發文字。記錄只在 WeAL 顯示，溫迪不會回覆。','After reconnecting to the same login, recover received text and check up to five minutes of sent and received text in selected chats. The results stay in WeAL and never trigger Wendi replies.','同じログインで再接続すると受信済みのテキストを復元し、選択したチャットの送受信を最大5分間分確認します。履歴は WeAL にのみ表示され、温迪は返信しません。','같은 로그인으로 다시 연결한 뒤 이미 받은 텍스트를 복구하고 선택한 대화에서 최대 5분 동안 주고받은 텍스트를 확인합니다. 기록은 WeAL에 표시되며 온디는 답장하지 않습니다.'],
 bridgeHistory_anchored:['已按上次收到的原消息核对断线文字。结果可能不完整。','已按上次收到的原訊息核對斷線文字。結果可能不完整。','Text recovery checked from the last received messages. Results may be incomplete.','最後に受信したメッセージを起点に履歴を確認しました。結果に欠落がある場合があります。','마지막으로 받은 메시지부터 기록을 확인했습니다. 결과가 불완전할 수 있습니다.'],
 bridgeHistory_captured_pending:['等待同一登录重新连接并恢复已接收文字。','等待同一登入重新連線並復原已接收的文字。','Waiting for the same login to reconnect and recover text already received.','同じログインの再接続後に受信済みテキストを復元します。','같은 로그인으로 다시 연결되면 이미 받은 텍스트를 복구합니다.'],
 bridgeHistory_captured_restored:['已恢复中断前收到的文字。断线期间的记录可能不完整。','已復原中斷前收到的文字。斷線期間的記錄可能不完整。','Text received before the interruption was restored. Messages missed offline may be absent.','切断前に受信したテキストを復元しました。切断中の記録は含まれない場合があります。','연결이 끊기기 전에 받은 텍스트를 복구했습니다. 연결이 끊긴 동안의 메시지는 누락될 수 있습니다.'],
 bridgeHistory_captured_unavailable:['本次未能保存已接收的文字。','此次未能儲存已接收的文字。','Could not save the text already received.','受信済みのテキストを保存できませんでした。','이미 받은 텍스트를 저장할 수 없었습니다.'],
 bridgeHistory_pending:['等待重连并读取缺失文字。','等待重新連線並讀取缺漏文字。','Waiting to reconnect and recover text.','再接続してテキストを復元するまで待機中です。','다시 연결하여 텍스트를 복구할 때까지 기다리는 중입니다.'],
 bridgeHistory_complete:['已读取本次请求范围内的断线文字。','已讀取此次要求範圍內的斷線文字。','Recovered text within the requested range.','指定範囲内のテキストを復元しました。','요청한 범위 내의 텍스트를 복구했습니다.'],
 bridgeHistory_partial:['仅取得部分断线文字。','僅取得部分斷線文字。','Recovered part of the missing text.','テキストを一部復元しました。','누락된 텍스트의 일부를 복구했습니다.'],
 bridgeHistory_unavailable:['本次未能读取断线文字。','此次未能讀取斷線文字。','Text recovery was unavailable.','テキストを復元できませんでした。','텍스트를 복구할 수 없었습니다.'],
 bridgeBound:['消息接口已绑定','訊息介面已綁定','Message interface bound','メッセージ接続を設定済み','메시지 연결 설정됨'],
 bridge_idle:['尚未连接消息接口','尚未連接訊息介面','Interface disconnected','未接続','미연결'],
 bridge_connecting:['正在连接本机服务','正在連接本機服務','Connecting to local service','ローカルサービスに接続中','로컬 서비스에 연결 중'],
 bridge_confirm:['已读到接口账号，请在下方确认','已讀取介面帳號，請確認','Interface account received; confirm below','アカウントを確認してください','아래 계정을 확인하세요'],
 bridge_connected:["消息通道已绑定。发送结果请查看发件箱回执。", "訊息通道已綁定。傳送結果請查看寄件匣回執。", "Channel bound. Check the outbox for send receipts.", "接続設定済み。送信結果は送信トレイで確認してください。", "채널 연결됨. 전송 결과는 보낸 편지함에서 확인하세요."],
 bridge_reconnecting:['接口已断开，正在重连','介面已中斷，正在重連','Disconnected; reconnecting','再接続中','연결 끊김. 재연결 중'],
 bridge_sleeping:['电脑休眠，连接已暂停','電腦睡眠，連線已暫停','Paused during sleep','スリープ中のため一時停止','절전 중 일시 중지'],
 bridgeDesktopUnreported:['消息服务未提供可供 macOS 核对的微信进程。','訊息服務未提供可供 macOS 核對的微信程序。','The service did not identify a WeChat process for macOS to verify.','サービスから macOS が確認できる WeChat プロセス情報が提供されていません。','서비스가 macOS에서 확인할 위챗 프로세스 정보를 제공하지 않았습니다.'],
 bridgeDesktopChecked:['macOS 已核对微信进程签名和启动时间。登录账号由消息服务报告。','macOS 已核對微信程序簽章及啟動時間。登入帳號由訊息服務回報。','macOS checked the WeChat process signature and start time. The message service reports the account.','macOS が WeChat プロセスの署名と起動時刻を確認しました。ログインアカウントはメッセージサービスが報告します。','macOS가 위챗 프로세스 서명과 시작 시간을 확인했습니다. 계정 정보는 메시지 서비스가 제공합니다.'],
 bridgeDesktopUnverified:['无法核对消息服务指定的微信进程。请检查微信和消息服务后重新连接。','無法核對訊息服務指定的微信程序。請檢查微信和訊息服務後重新連接。','Could not verify the WeChat process specified by the service. Check WeChat and the service, then reconnect.','サービスが指定した WeChat プロセスを確認できません。WeChat とサービスを確認して再接続してください。','서비스가 지정한 위챗 프로세스를 확인할 수 없습니다. 위챗과 서비스를 확인한 뒤 다시 연결하세요.'],
 bridgeDesktopChanged:['消息服务报告的微信进程已变化。请重新连接并确认账号。','訊息服務回報的微信程序已變更。請重新連接並確認帳號。','The WeChat process binding changed. Reconnect and confirm the account.','WeChat プロセスの接続情報が変わりました。再接続してアカウントを確認してください。','위챗 프로세스 연결 정보가 바뀌었습니다. 다시 연결하고 계정을 확인하세요.'],
 bridgeIdentityOnly:['当前消息服务仅报告了账号，在线状态未知。','目前訊息服務僅回報帳號，線上狀態未知。','This service reported an account ID. Its online status is unknown.','アカウント情報のみ取得しました。オンライン状態は不明です。','서비스가 계정 정보만 제공했습니다. 온라인 상태는 알 수 없습니다.'],
 bridge_waitingLogin:['收发已暂停，等待消息服务确认账号在线。','收發已暫停，等待訊息服務確認帳號在線。','Messaging paused until the service confirms the account is online.','アカウントのオンライン状態を確認するまで送受信を一時停止します。','메시지 서비스가 계정의 온라인 상태를 확인할 때까지 송수신을 일시 중지합니다.'],
 bridge_error:['连接已停止，请检查下方原因','連線已停止，請檢查原因','Connection stopped; see the reason below','接続停止。以下の理由を確認してください','연결 중지. 아래 원인을 확인하세요'],
 bridgeAddress:['请填写 127.0.0.1 的 HTTP 地址和 1024–65535 端口，不能填写 WeAL 自己的端口。','請填寫 127.0.0.1 的 HTTP 位址與有效連接埠，勿填 WeAL 自己的連接埠。','Use an HTTP address at 127.0.0.1 with a port from 1024–65535, distinct from WeAL.','127.0.0.1 の HTTP と 1024–65535 のポートを指定してください。WeAL 自身のポートは使えません。','127.0.0.1 HTTP 주소와 1024–65535 포트를 입력하세요. WeAL 포트는 사용할 수 없습니다.'],
 bridgeToken:['请从本机消息服务复制完整访问令牌。','請複製本機訊息服務的完整權杖。','Copy the full token from your local message service.','ローカルサービスの完全なトークンを貼り付けてください。','로컬 메시지 서비스의 전체 토큰을 복사하세요.'],
 bridgeKeychain:['钥匙串不可用，未保存令牌。请解锁 Mac 后重试。','鑰匙圈無法使用，未儲存權杖。請解鎖 Mac。','Keychain unavailable. Nothing was saved. Unlock the Mac and try again.','キーチェーンが利用できません。Mac を解除して再試行してください。','키체인을 사용할 수 없습니다. Mac 잠금을 해제하고 다시 시도하세요.'],
 bridgeConfigRead:['无法读取连接设置。请重新填写并保存。','無法讀取設定，請重新儲存。','Cannot read connection settings. Enter and save them again.','接続設定を再入力して保存してください。','연결 설정을 다시 입력하고 저장하세요.'],
 bridgeConfigWrite:['设置没有保存成功，请检查当前用户目录的写入权限。','儲存失敗，請檢查使用者目錄寫入權限。','Settings were not saved. Check write access to your user folder.','保存できません。ユーザーフォルダの書き込み権限を確認してください。','저장하지 못했습니다. 사용자 폴더 쓰기 권한을 확인하세요.'],
 bridgeUnavailable:['本机服务不可达。请先启动兼容的消息服务并核对地址。','服務無法連線，請啟動相容服務並核對位址。','Service unreachable. Start a compatible message service and check its address.','対応サービスを起動して接続先を確認してください。','호환 서비스를 실행하고 주소를 확인하세요.'],
 bridgeDisconnected:['消息接口已断开，尚未确认的发送不会自动重试。','介面已中斷，未確認的傳送不會自動重試。','Interface disconnected. Unconfirmed sends will not be retried.','切断されました。未確認の送信は再試行しません。','연결이 끊겼습니다. 미확인 전송은 재시도하지 않습니다.'],
 bridgeUnauthorized:['令牌被拒绝。请更新令牌并重新连接。','權杖被拒絕，請更新後重連。','Token rejected. Update it and reconnect.','トークンが拒否されました。更新して再接続してください。','토큰이 거부되었습니다. 갱신 후 다시 연결하세요.'],
 bridgeOccupied:['接口正被另一个应用占用。请先断开那个应用。','介面正被其他應用使用，請先中斷該應用。','Another app is using the interface. Disconnect it first.','別のアプリが使用中です。先に切断してください。','다른 앱이 사용 중입니다. 먼저 연결을 해제하세요.'],
 bridgeProtocol:['本机服务的接口格式不兼容，无法绑定。','介面格式不相容，無法綁定。','Incompatible local service protocol. Binding refused.','プロトコルに互換性がありません。','호환되지 않는 프로토콜입니다.'],
 bridgeIdentity:['接口没有返回有效账号。请检查消息服务的登录状态。','介面未傳回有效帳號，請確認登入狀態。','No valid account returned. Check the message service login.','有効なアカウントがありません。ログイン状態を確認してください。','유효한 계정이 없습니다. 로그인 상태를 확인하세요.'],
 bridgeAccountChanged:['接口账号发生变化，已停止收发。请重新连接并确认账号。','帳號已變更，收發已停止。請重連並確認帳號。','Account changed. Messaging stopped. Reconnect and confirm the account.','アカウントが変わったため停止しました。再接続して確認してください。','계정이 변경되어 송수신을 중지했습니다. 재연결 후 확인하세요.'],
 bridgeLoginSessionChanged:['登录会话已变化或标识无效。请重新连接并确认账号。','登入階段已變更或識別碼無效。請重新連線並確認帳號。','The login session changed or its identifier was invalid. Reconnect and confirm the account.','ログインセッションが変わったか、識別子が無効です。再接続してアカウントを確認してください。','로그인 세션이 변경되었거나 식별자가 올바르지 않습니다. 다시 연결하여 계정을 확인하세요.'],
 bridgeLoginSessionReported:['消息服务已提供本次登录的标识，收发会按此标识核对。','訊息服務已提供本次登入的識別碼，收發時會核對。','The service supplied a login session identifier for checking incoming messages and outgoing requests.','受信と送信の照合に使用するログインセッション識別子をサービスから受け取りました。','서비스가 메시지 수신 및 발신 확인에 사용할 로그인 세션 식별자를 제공했습니다.'],
 bridgeConfirm:['请确认当前显示的账号，再允许接收消息。','請先確認目前帳號。','Confirm the displayed account before enabling receipt.','表示されたアカウントを確認してください。','표시된 계정을 먼저 확인하세요.'],
 bridgeReceiveError:['消息保存失败，已停止收发。请检查磁盘空间后重新连接。','訊息儲存失敗，請檢查磁碟空間後重連。','Message storage failed. Check disk space and reconnect.','保存に失敗しました。空き容量を確認して再接続してください。','메시지 저장 실패. 디스크 공간 확인 후 다시 연결하세요.']
};
for (const [key, labels] of Object.entries(bridgeTranslations)) {
 strings[key] = Object.fromEntries(['zh-CN','zh-TW','en-US','ja-JP','ko-KR'].map((locale,index)=>[locale,labels[index]]));
 strings[key]['en-GB'] = labels[2];
}
let bridgeUrlDraft = null, bridgeTokenDraft = '', nativeChatsDraft = '', nativeDraftContext = null;
let contactRevision = null, contactQuery = '', contactPage = 0, contactSelection = new Set();
function nativeContactLabel(row) {
 const name = row.remark?.trim() ? row.remark : row.nickname?.trim() ? row.nickname : '';
 const details = [];
 if (row.nickname?.trim() && row.nickname !== name)
  details.push(esc(t('bridgeNativeContactNickname'))+' · <bdi>'+esc(row.nickname)+'</bdi>');
 if (row.alias?.trim()) details.push(esc(t('bridgeNativeContactAlias'))+' · <bdi>'+esc(row.alias)+'</bdi>');
 return '<span class="native-contact-label">'+(name?'<bdi>'+esc(name)+'</bdi>':'')+
  '<small>'+esc(t(row.kind === 'group' ? 'bridgeNativeContactGroup' : 'bridgeNativeContactPrivate'))+
  ' · <bdi><code>'+esc(row.id)+'</code></bdi></small>'+
  details.map(detail=>'<small>'+detail+'</small>').join('')+'</span>';
}
function nativeContactPicker(b, setup) {
 if (b.phase !== 'confirm' || (!b.personal && b.directoryAvailable !== true)) {
  contactRevision = null; contactQuery = ''; contactPage = 0; contactSelection.clear(); return '';
 }
 const directory = setup?.contacts;
 const applied = b.personal ? setup?.conversations : setup?.directorySelection;
 let content = btn(b.personal?'bridgeNativeDirectory':'bridgeProviderDirectory', 'macNativeLoadContacts', busy, true);
 if (!b.personal && applied?.length) content += '<p>'+t('bridgeProviderSelectionApplied')+' '+applied.length+'</p>';
 if (!directory) {
  contactRevision = null; contactQuery = ''; contactPage = 0; contactSelection.clear(); return content;
 }
 if (contactRevision !== directory.revision) {
  contactRevision = directory.revision; contactSelection = new Set(applied || []); contactPage = 0;
 }
 const needle = contactQuery.normalize('NFKC').toLowerCase();
 const rows = directory.entries.filter(row => [row.id, row.nickname, row.remark, row.alias].some(value =>
  typeof value === 'string' && value.normalize('NFKC').toLowerCase().includes(needle)));
 const pages = Math.max(1, Math.ceil(rows.length / 100));
 contactPage = Math.min(contactPage, pages - 1);
 const visible = rows.slice(contactPage * 100, (contactPage + 1) * 100);
 const note = directory.source === 'provider'
  ? t(directory.complete ? 'bridgeProviderDirectoryComplete' : 'bridgeProviderDirectoryPartial')+' '+t('bridgeProviderDirectoryNote')
  : t(directory.source === 'native_local_database' && directory.complete === true ? 'bridgeNativeDirectoryComplete' : 'bridgeNativeDirectoryNote');
 content += '<p>'+note+'</p><label>'+t('bridgeNativeContactSearch')+
  '<input id="nativeContactQuery" maxlength="128" value="'+esc(contactQuery)+'"></label>'+
  '<p>'+t('bridgeNativeContactSelected')+' <span id="nativeContactCount">'+contactSelection.size+'</span> / 512</p>'+
  '<div class="records">'+visible.map(row=>'<label class="check"><input type="checkbox" data-native-contact="'+esc(row.id)+'" '+
   (contactSelection.has(row.id)?'checked ':'')+(busy?'disabled':'')+'>'+nativeContactLabel(row)+'</label>').join('')+'</div>'+
  (!visible.length?'<p>'+t(b.personal?'bridgeNativeContactEmpty':'bridgeProviderContactEmpty')+'</p>':'')+
  '<button data-native-page="-1" '+(busy || !contactPage?'disabled':'')+'>'+t('bridgeNativeContactPrevious')+'</button> '+
  (contactPage + 1)+' / '+pages+' <button data-native-page="1" '+(busy || contactPage + 1 >= pages?'disabled':'')+'>'+t('bridgeNativeContactNext')+'</button>'+ 
  btn('bridgeNativeUseContacts', 'macNativeUseContacts', busy);
 return content;
}
function macBridgeView(s) {
 const simple=typeof window!=='undefined' && window.wealMode?.get()==='simple';
 const b = s.messageBridge || {}, active = !['idle','error',undefined].includes(b.phase);
 if (b.phase !== 'confirm' || (!b.personal && b.directoryAvailable !== true)) {
  contactRevision = null; contactQuery = ''; contactPage = 0; contactSelection.clear();
 }
 const setup = b.nativeSetup;
 const accountWide=b.accountWide === true || setup?.accountWide === true || (b.personalBundled === true && !setup?.launchOwned);
 if ((setup?.draftContext ?? null) !== nativeDraftContext) {
  nativeDraftContext = setup?.draftContext ?? null;
  nativeChatsDraft = '';
 }
 const client=s.localClient;
 const detected=client?.installed || client?.running;
 const stage=setup?.prepared?'wxLogin':setup?.reviewed?'wxPrepare':'wxStart';
 const state=s.statusUnavailable?'stateUnavailable':b.phase==='connected'?
   (b.onlineReported!==true?'bridgeIdentityOnly':b.personal?'wxBound':'bridgeBound'):
   active || b.phase==='error'?'bridge_'+b.phase:'wxDisconnected';
 const summary='<section class="panel"><h2 role="status">'+esc(t(state))+'</h2>'+
   (client?.installed||client?.running?'<p>'+t('wxDetected')+' '+esc(client.version||'')+(client.build?' ('+esc(client.build)+')':'')+'</p>':'')+
   (b.phase==='connected'?'<p>'+t('wxCount')+' · '+Number(b.received||0)+'　'+t(b.sendEnabled?'wxSendOn':'wxSendOff')+'</p>':'')+
   '<p>'+t('wxApi')+' · '+t(s.statusUnavailable?'stateUnavailable':s.online?'running':'offline')+'</p></section>';
 const setupPanel = setup ? '<section class="panel">'+
   (!active?'<h2>'+t(stage)+'</h2>':'')+
   (!setup.prepared && !active?'<p>'+t('bridgeNativeTarget')+'</p><p>'+t('bridgeNativeSetupNote')+'</p>':'')+
   (!active && !setup.source && b.personalBundled?(detected?btn('wxReview','macNativeReviewClient',busy):btn('bridgeNativeChoose','macNativeChooseClient',busy)):'')+
   (!active && b.personalBundled && setup.source && !setup.prepared? (setup.reviewed?btn('bridgeNativePrepare','macNativePrepareClient',busy):btn('bridgeNativeReview','macNativeReviewClient',busy)):'')+
   (!active && setup.prepared && b.personalBundled?btn('bridgeNativeConnect','macPersonalConnect',busy):'')+
   '<details data-wx-fold="setup"><summary>'+t('bridgeNativeSetupTitle')+'</summary>'+
   (setup.source?'<p><code>'+esc(setup.source)+'</code></p>':'')+
   (setup.source || detected?btn('bridgeNativeChoose','macNativeChooseClient',busy || active,true):'')+
   (setup.source && (setup.reviewed || setup.prepared)?btn('bridgeNativeReview','macNativeReviewClient',busy || active,true):'')+
   (setup.prepared?btn('bridgeNativePrepare','macNativePrepareClient',busy || active || !setup.reviewed,true):'')+
   (setup.source?btn('bridgeNativeForget','macNativeForgetClient',busy || active,true):'')+
   (setup.prepared && !accountWide?'<p>'+t('bridgeNativePrepared')+'</p><code>'+esc(setup.prepared)+'</code>'+
     '<label>'+t('bridgeNativeChats')+'<textarea id="nativeChats" maxlength="65536" '+(busy || active || setup.launchOwned?'disabled':'')+'>'+esc(setup.launchOwned?(setup.conversations||[]).join('\n'):nativeChatsDraft)+'</textarea></label>':'')+
   (setup.chatDraftSaved?'<p>'+t('bridgeNativeChatDraftSaved')+'</p>'+
     btn('bridgeNativeClearChatDraft','macNativeClearChatDraft',busy,true):'')+
   '</details>'+(setup.chatDraftError?'<p role="status">'+esc(t(setup.chatDraftError))+'</p>':'')+
   (setup.error?'<p role="status">'+esc(t(setup.error))+'</p>':'')+'</section>' : '';
 const buttons = btn('bridgeSave','macBridgeSave',busy,true) + btn('bridgeConnect','macBridgeConnect',busy || !b.configured || active) +
   btn('bridgeForget','macBridgeForget',busy || !b.configured,true);
 const sendOption = b.textAvailable || b.quoteAvailable
   ? '<label class="check"><input type="checkbox" id="bridgeSend">'+t(b.textAvailable?'bridgeSendLabel':'bridgeQuoteOnlySendLabel')+'</label>'
   : '<p>'+t('bridgeScopedSendUnavailable')+'</p>';
 const kinds=(b.attachmentKinds||[]).map(kind=>t('bridgeMedia_'+kind));
 const mediaInfo=kinds.length?'<p>'+t('bridgeMediaKinds')+' · '+kinds.map(esc).join(' / ')+'</p>':'';
 const quotedKinds=(b.quoteMediaKinds||[]).map(kind=>t('bridgeMedia_'+kind));
 const quoteMediaInfo=quotedKinds.length?'<p>'+t('bridgeQuoteMediaKinds')+' · '+quotedKinds.map(esc).join(' / ')+'</p>':'';
 const paneOption = b.canCompareAccountPane ? '<label class="check"><input type="checkbox" id="bridgeComparePane">'+t('bridgeComparePane')+'</label>' : '';
 const historyOption = b.historyIntervalAvailable
  ? '<label class="check"><input type="checkbox" id="bridgeRecoverMessages">'+t('bridgeRecoverMessagesConsent')+'</label>'
  : b.historyAvailable ? '<label class="check"><input type="checkbox" id="bridgeHistory">'+t(b.personal?(b.nativeHistoryAvailable?'bridgeNativeHistoryConsent':'bridgeCapturedHistoryConsent'):'bridgeHistoryConsent')+'</label>' : '';
 const sentTextOption = b.sentMessagesAvailable ? '<label class="check"><input type="checkbox" id="bridgeSentMessages">'+t('bridgeSentMessagesConsent')+'</label>'
  : b.sentTextAvailable ? '<label class="check"><input type="checkbox" id="bridgeSentText">'+t('bridgeSentTextConsent')+'</label>' : '';
 const resumeNotice = b.personal ? (b.autoResume ? 'bridgePersonalResumeEnabled' : 'bridgePersonalResumeScope') :
  (b.autoResume ? 'bridgeResumeEnabled' : 'bridgeResumeScope');
 const resumeOption = b.autoResume || b.canSaveResume
  ? '<p>'+t(resumeNotice)+'</p>'+
    btn(b.autoResume ? 'disableAutoConnect' : 'enableAutoConnect','macBridgeAutoResume',busy,true)
  : '';
 const confirm = b.phase === 'confirm' && simple && accountWide ? '<code>'+esc(b.candidate)+'</code><p>'+t('wxPolicy')+'</p><p>'+t('pairBackendConsent')+'</p>'+btn('wxAccountLink','macBridgeBind',busy) : b.phase === 'confirm' ? '<code>'+esc(b.candidate)+'</code>'+(accountWide?'<p>'+t('wxPolicy')+'</p>':nativeContactPicker(b, setup))+'<label class="check"><input type="checkbox" id="bridgeConfirmed">'+t('bridgeConfirmLabel')+'</label>'+paneOption+sentTextOption+historyOption+mediaInfo+quoteMediaInfo+sendOption+btn(accountWide?'wxAccountLink':'bridgeBind','macBridgeBind',busy || (b.personal && !accountWide && !setup?.conversations?.length)) : '';
 const status = '<p role="status">'+t('bridge_'+(b.phase || 'idle'))+'</p>'+
   (['confirm','connected'].includes(b.phase)?'<p>'+t(b.desktopInstanceChecked?'bridgeDesktopChecked':'bridgeDesktopUnreported')+'</p>':'')+
   (b.loginSessionReported && ['confirm','connected'].includes(b.phase)?'<p>'+t('bridgeLoginSessionReported')+'</p>':'')+
   (b.accountPaneMatched?'<p>'+t('bridgePaneMatched')+'</p>':'')+
   (b.onlineReported===false && ['confirm','connected'].includes(b.phase)?'<p>'+t('bridgeIdentityOnly')+'</p>':'')+
   (b.error?'<p role="status">'+esc(t(b.error))+'</p>':'')+confirm+
   (b.phase==='connected'?'<p>'+t(b.quoteEnabled?'bridgeQuoteReady':'bridgeQuoteUnavailable')+'</p>':'')+
   (b.phase==='connected' && (b.syncSentMessages || b.syncSentText)?'<p>'+t(b.syncSentMessages?'bridgeSentMessagesActive':'bridgeSentTextActive')+'</p>':'')+
   (b.backfillStatus?'<p role="status">'+esc(t(b.backfillStatus.errors.length?'bridgeRecoveredUnavailable':'bridgeRecoveredCount').replace('{count}',String(b.backfillStatus.rows)))+'</p>':'')+
   (b.historyStatus?'<p role="status">'+esc(t('bridgeHistory_'+b.historyStatus))+'</p>':b.gaps?'<p>'+t('bridgeGap')+'</p>':'')+resumeOption+
   (b.resumeError?'<p role="status">'+esc(t(b.resumeError))+'</p>':'')+
   (active?btn('bridgeStop','macBridgeStop',busy,true):'');
 const account = b.canReadAccount ? (b.selectedWechatId ?
   '<p>'+t('bridgeSelectedAccount')+' <code>'+esc(b.selectedWechatId)+'</code></p>'+
     btn('bridgeClearDesktopAccount','macClearDesktopAccount',busy || active,true) :
   '<p>'+t('bridgeAccountInstructions')+'</p>'+btn('bridgeSelectDesktopAccount','macSelectDesktopAccount',busy || active,true)) : '';
 const accountOptions=account && !accountWide?'<details data-wx-fold="account" '+(b.selectedWechatId?'open':'')+'><summary>'+t('bridgeSelectDesktopAccount')+'</summary>'+account+'</details>':'';
 const native = b.personal || account || !b.personalBundled ? '<section class="panel"><h2>'+t('bridgeNativeTitle')+'</h2>'+accountOptions+
   (b.personalBundled?'':'<p>'+t('bridgeNativeUnavailable')+'</p>')+
   (b.personal?status:'')+'</section>' : '';
 if(simple && accountWide)return summary+
   (active?'<section class="panel">'+(b.phase==='confirm'?confirm:'<p>'+t('wxPolicy')+'</p>')+
    (b.error?'<p role="status">'+esc(t(b.error))+'</p>':'')+btn('bridgeStop','macBridgeStop',busy,true)+'</section>':setupPanel);
 return summary+(accountWide && b.phase==='connected'?'<section class="panel"><p>'+t('wxPolicy')+'</p></section>':'')+(active?native+setupPanel:setupPanel+native)+'<section class="panel"><details data-wx-fold="external" '+(b.configured || b.configError || (active && !b.personal)?'open':'')+'><summary>'+t('bridgeTitle')+'</summary><p>'+t(b.personalBundled?'bridgeExternalNote':'bridgeNote')+'</p>'+
   '<label>'+t('bridgeUrl')+'<input id="bridgeUrl" type="url" autocomplete="off" maxlength="80" value="'+esc(bridgeUrlDraft ?? b.url ?? 'http://127.0.0.1:58080')+'"></label>'+
   '<label>'+t('bridgeSecret')+'<input id="bridgeToken" type="password" autocomplete="off" maxlength="256" value="'+esc(bridgeTokenDraft)+'"></label>'+
   '<div class="actions">'+buttons+'</div>'+(b.personal?'':status)+
   (b.configError?'<p role="status">'+esc(t(b.configError))+'</p>':'')+
   '<p>'+t('bridgeScope')+'</p></details></section>';
}
function macBridgePayload(op) {
 if (op === 'macNativeUseContacts') return {revision:contactRevision, conversations:[...contactSelection]};
 if (op === 'macPersonalConnect') return {conversations:nativeChatsDraft.split(/\r?\n/).map(id=>id.trim()).filter(Boolean)};
 if (op === 'macBridgeSave') {
  const value = {url: bridgeUrlDraft ?? service.messageBridge?.url, token: bridgeTokenDraft};
  bridgeTokenDraft = ''; return value;
 }
 if (op === 'macBridgeBind' && typeof window!=='undefined' && window.wealMode?.get()==='simple' &&
     (service.messageBridge?.accountWide || service.messageBridge?.nativeSetup?.accountWide))
  return {self:service.messageBridge?.candidate,confirmed:true,
   sendEnabled:service.messageBridge?.textAvailable===true || service.messageBridge?.quoteAvailable===true,
   capabilities:{text:service.messageBridge?.textAvailable===true,quote:service.messageBridge?.quoteAvailable===true,
    kinds:service.messageBridge?.attachmentKinds||[],quoteMediaKinds:service.messageBridge?.quoteMediaKinds||[]}};
 if (op === 'macBridgeBind') return {self: service.messageBridge?.candidate,
  confirmed: document.querySelector('#bridgeConfirmed')?.checked === true,
  compareAccountPane: document.querySelector('#bridgeComparePane')?.checked === true,
  sendEnabled: document.querySelector('#bridgeSend')?.checked === true,
  recoverHistory: document.querySelector('#bridgeHistory')?.checked === true,
  capabilities: {text: service.messageBridge?.textAvailable === true, quote: service.messageBridge?.quoteAvailable === true,
   syncSentText: document.querySelector('#bridgeSentText')?.checked === true,
   syncSentMessages: document.querySelector('#bridgeSentMessages')?.checked === true,
   recoverMessages: document.querySelector('#bridgeRecoverMessages')?.checked === true,
   nativeHistory: service.messageBridge?.nativeHistoryAvailable === true,
   ...(service.messageBridge?.quoteMediaKinds?.length ? {quoteMediaKinds:service.messageBridge.quoteMediaKinds} : {}),
   ...(service.messageBridge?.attachmentKinds ? {kinds:service.messageBridge.attachmentKinds} : {})}};
 return {};
}
document.addEventListener('input', event => {
 if (event.target.id === 'nativeContactQuery') {
  contactQuery = event.target.value; contactPage = 0;
  const start = event.target.selectionStart; render();
  const input = document.querySelector('#nativeContactQuery'); input?.focus(); input?.setSelectionRange(start, start);
 }
 if (event.target.id === 'nativeChats') nativeChatsDraft = event.target.value;
 if (event.target.id === 'bridgeUrl') bridgeUrlDraft = event.target.value;
 if (event.target.id === 'bridgeToken') bridgeTokenDraft = event.target.value;
});
document.addEventListener('change', event => {
 const chat = event.target.dataset.nativeContact;
 if (!chat || busy) return;
 if (event.target.checked && contactSelection.size < 512) contactSelection.add(chat);
 else { contactSelection.delete(chat); event.target.checked = false; }
 const count = document.querySelector('#nativeContactCount'); if (count) count.textContent = contactSelection.size;
});
document.addEventListener('click', event => {
 const control = event.target.closest('[data-native-page]');
 if (!control || control.disabled || busy) return;
 contactPage = Math.max(0, contactPage + Number(control.dataset.nativePage)); render();
});
