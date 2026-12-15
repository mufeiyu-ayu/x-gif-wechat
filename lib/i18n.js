/* X 单 GIF 助手 - 6 语言国际化模块 (exposes globalThis.__XGifI18n) */
(function (root) {
  'use strict';

  var LANGUAGES = [
    { code: 'auto', label: 'Auto' },
    { code: 'zh-CN', label: '简体中文' },
    { code: 'zh-TW', label: '繁體中文' },
    { code: 'en', label: 'English' },
    { code: 'ja', label: '日本語' },
    { code: 'ko', label: '한국어' },
    { code: 'es', label: 'Español' },
  ];

  var SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es'];

  var MESSAGES = {
    'zh-CN': {
      appName: 'X 单 GIF 助手',

      menuSticker: '表情包',
      menuHd: '高清动图',
      menuMp4: '原画 MP4',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4.5 MB',
      badgeMp4: '不转码',

      fileSuffixSticker: '表情包',
      fileSuffixHd: '动图',

      toastResolving: '正在解析媒体链接…',
      toastQueued: '排队等待中…',
      toastFetching: '正在获取原视频…',
      toastConverting: '正在转换{{mode}} {{percent}}%',
      toastSaving: '正在保存到下载目录…',
      toastDownloading: '正在保存到下载目录…',
      toastPending: '仍在下载，可在浏览器中查看进度',
      toastSaved: '已保存 {{size}}',
      toastSavedTruncated: '已保存 {{size}}（截取前 12 秒）',
      toastSavedMp4: '已保存 MP4',
      toastErrorPrefix: '下载失败：',
      errNoMediaUrl: '未找到该 GIF 的视频直链，请播放或刷新后重试',
      errNoEncoder: 'GIF 编码组件未就绪，请刷新页面后重试',
      errExceedLimit: '压缩后仍超出体积上限，建议改用「高清动图」或「原画 MP4」',
      errFileTooLarge: '视频超过 45 MB，建议直接选择「原画 MP4」下载',
      errFetchFailed: '视频拉取失败，请检查网络连接',
      errDownloadFailed: '文件保存失败，请检查浏览器下载权限',
      errDownloadCanceled: '下载已取消或中断',

      popupLangLabel: '界面语言',
      popupLangAuto: '跟随浏览器',
      popupFolderLabel: '下载位置',
      folderDefault: '浏览器默认下载目录',
      folderChoose: '选择文件夹',
      folderChange: '更改',
      folderReset: '恢复浏览器默认下载目录',
      folderReselect: '重新选择',
      folderGrant: '授权',
      folderPrompt: '已记住此文件夹。点击「授权」允许写入，无需重新选择。',
      errFolderAccess: '文件夹未获授权或已不可用，请在扩展中授权或更改下载位置。',
      errFolderWrite: '保存失败，请检查网络、文件夹权限和剩余空间。',
      popupVideoLabel: '支持普通短视频',
      popupVideoHint: '转 GIF 时最多截取前 12 秒',
      popupTipGuide: '使用指南',
      popupSaveFailed: '保存失败，请重试',

      guideTitle: '右键，存这张。',
      guideSubtitle: '在 X 上右键喜欢的动图，选一种格式保存。',
      guideBackToX: '打开 X',
      guideLocal: '本地转码',
      guidePrivacyLink: '隐私说明',
      demoSkate: '滑板 · 预览格式菜单',
      demoDog: '小狗 · 预览格式菜单',
      demoCherries: '樱桃 · 预览格式菜单',
      demoStar: '星星 · 预览格式菜单',
      close: '关闭',
      guideStep3Desc: '点击「选择文件夹」指定本机保存位置。选择后，点右侧的重置图标可恢复默认下载目录。',
      guideSpecsTitle: '三档格式规格',
      guideSpecStickerDesc: '适合聊天和收藏',
      guideSpecHdDesc: '保留更多细节，适合分享',
      guideSpecMp4Desc: '直接保存视频，优先选择高码率版本',
      guidePlatformsTitle: '多平台通用兼容',
      guidePlatformsList: '微信 · QQ · 飞书 · 钉钉 · Telegram · Discord · Slack',
      guideTipsTitle: '进阶小技巧',
      guideTipShift: '+ 右键跳过扩展菜单',
      guideTipSingle: '滑动卡片或引用推文中如未识别出目标，请先播放该 GIF 再右键。',
      guideTipTruncate: '超过 12 秒的视频转 GIF 时会自动截取前 12 秒，确保体积与清晰度平衡。',
      guidePrivacyTitle: '本地转码与隐私',
      guidePrivacyDesc: '扩展在 X 页面内存中暂存帖子 ID、作者名和媒体链接，用于匹配你选中的视频。视频从 X 下载，在浏览器内转码，不上传到开发者服务器。自选文件夹的访问授权仅保存在本机。语言和短视频偏好可通过 Chrome 同步。',
    },

    'zh-TW': {
      appName: 'X 單 GIF 助手',

      menuSticker: '貼圖版',
      menuHd: '高畫質動圖',
      menuMp4: '原畫 MP4',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4.5 MB',
      badgeMp4: '不轉檔',

      fileSuffixSticker: '貼圖',
      fileSuffixHd: '動圖',

      toastResolving: '正在解析媒體連結…',
      toastQueued: '排隊等待中…',
      toastFetching: '正在擷取原始影片…',
      toastConverting: '正在轉換{{mode}} {{percent}}%',
      toastSaving: '正在儲存至下載資料夾…',
      toastDownloading: '正在儲存至下載資料夾…',
      toastPending: '仍在下載，可在瀏覽器中查看進度',
      toastSaved: '已儲存 {{size}}',
      toastSavedTruncated: '已儲存 {{size}}（擷取前 12 秒）',
      toastSavedMp4: '已儲存 MP4',
      toastErrorPrefix: '下載失敗：',
      errNoMediaUrl: '找不到該 GIF 的影片連結，請播放或重新整理後重試',
      errNoEncoder: 'GIF 編碼元件尚未就緒，請重新整理頁面後重試',
      errExceedLimit: '壓縮後仍超出體積上限，建議改選「高畫質動圖」或「原畫 MP4」',
      errFileTooLarge: '影片超過 45 MB，建議改選「原畫 MP4」直接下載',
      errFetchFailed: '影片擷取失敗，請檢查網路連線',
      errDownloadFailed: '檔案儲存失敗，請檢查瀏覽器下載權限',
      errDownloadCanceled: '下載已取消或中斷',

      popupLangLabel: '介面語言',
      popupLangAuto: '跟隨瀏覽器',
      popupFolderLabel: '下載位置',
      folderDefault: '瀏覽器預設下載位置',
      folderChoose: '選擇資料夾',
      folderChange: '更改',
      folderReset: '恢復瀏覽器預設下載位置',
      folderReselect: '重新選擇',
      folderGrant: '授權',
      folderPrompt: '已記住此資料夾。按「授權」允許寫入，不必重新選擇。',
      errFolderAccess: '資料夾未獲授權或無法使用，請在擴充功能中授權或更改下載位置。',
      errFolderWrite: '儲存失敗，請檢查網路、資料夾權限及剩餘空間。',
      popupVideoLabel: '支援一般短影片',
      popupVideoHint: '轉 GIF 時最多擷取前 12 秒',
      popupTipGuide: '使用指南',
      popupSaveFailed: '儲存失敗，請重試',

      guideTitle: '右鍵，存這張。',
      guideSubtitle: '在 X 上右鍵點選喜歡的動圖，選擇格式儲存。',
      guideBackToX: '開啟 X',
      guideLocal: '本機轉檔',
      guidePrivacyLink: '隱私說明',
      demoSkate: '滑板 · 預覽格式選單',
      demoDog: '小狗 · 預覽格式選單',
      demoCherries: '櫻桃 · 預覽格式選單',
      demoStar: '星星 · 預覽格式選單',
      close: '關閉',
      guideStep3Desc: '按「選擇資料夾」指定本機儲存位置。按右側的重設圖示可恢復預設下載位置。',
      guideSpecsTitle: '三檔格式規格',
      guideSpecStickerDesc: '適合聊天和收藏',
      guideSpecHdDesc: '保留更多細節，適合分享',
      guideSpecMp4Desc: '直接儲存影片，優先選擇高位元率版本',
      guidePlatformsTitle: '多平台通用相容',
      guidePlatformsList: '微信 · QQ · LINE · 飛書 · Telegram · Discord · Slack',
      guideTipsTitle: '進階小技巧',
      guideTipShift: '+ 右鍵略過擴充功能選單',
      guideTipSingle: '滑動卡片或引用貼文中若無法辨識目標，請先播放該 GIF 再按右鍵。',
      guideTipTruncate: '超過 12 秒的影片轉 GIF 時將自動擷取前 12 秒，維持體積與畫質平衡。',
      guidePrivacyTitle: '本機轉檔與隱私',
      guidePrivacyDesc: '擴充功能在 X 頁面記憶體中暫存貼文 ID、作者名稱和媒體連結，以辨識選取的影片。影片從 X 下載，在瀏覽器內轉檔，不上傳至開發者伺服器。自選資料夾的存取授權僅保存在本機。語言和短影片偏好可透過 Chrome 同步。',
    },

    en: {
      appName: 'X GIF Saver',

      menuSticker: 'Sticker GIF',
      menuHd: 'HD GIF',
      menuMp4: 'Original MP4',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4.5 MB',
      badgeMp4: 'As is',

      fileSuffixSticker: 'sticker',
      fileSuffixHd: 'hd',

      toastResolving: 'Resolving media URL…',
      toastQueued: 'Queued…',
      toastFetching: 'Fetching video…',
      toastConverting: 'Encoding {{mode}} {{percent}}%',
      toastSaving: 'Saving to Downloads…',
      toastDownloading: 'Saving to Downloads…',
      toastPending: 'Download in progress. Check Chrome for updates.',
      toastSaved: 'Saved {{size}}',
      toastSavedTruncated: 'Saved {{size}} (first 12s)',
      toastSavedMp4: 'MP4 saved',
      toastErrorPrefix: 'Failed: ',
      errNoMediaUrl: 'Could not find media URL. Play the clip or refresh and try again.',
      errNoEncoder: 'GIF encoder not ready. Refresh the page and try again.',
      errExceedLimit: 'Still over size limit after compression. Try HD GIF or Original MP4.',
      errFileTooLarge: 'Video exceeds 45 MB. Download Original MP4 instead.',
      errFetchFailed: 'Failed to fetch video. Check your network connection.',
      errDownloadFailed: 'Download failed. Check browser download permissions.',
      errDownloadCanceled: 'Download canceled or interrupted',

      popupLangLabel: 'Language',
      popupLangAuto: 'Follow Browser',
      popupFolderLabel: 'Save to',
      folderDefault: 'Default downloads folder',
      folderChoose: 'Choose folder',
      folderChange: 'Change',
      folderReset: 'Use the default downloads folder',
      folderReselect: 'Select again',
      folderGrant: 'Allow',
      folderPrompt: 'Folder remembered. Click Allow to enable writing.',
      errFolderAccess: 'Folder access unavailable. Allow access or change the folder in the extension.',
      errFolderWrite: 'Save failed. Check your connection, folder access and free space.',
      popupVideoLabel: 'Enable on Videos',
      popupVideoHint: 'GIFs use up to the first 12 seconds',
      popupTipGuide: 'User Guide',
      popupSaveFailed: 'Could not save. Try again.',

      guideTitle: 'Right-click. Save it.',
      guideSubtitle: 'Right-click the GIF you want on X and choose a format.',
      guideBackToX: 'Open X',
      guideLocal: 'Local conversion',
      guidePrivacyLink: 'Privacy',
      demoSkate: 'Skateboard · Preview formats',
      demoDog: 'Dog · Preview formats',
      demoCherries: 'Cherries · Preview formats',
      demoStar: 'Star · Preview formats',
      close: 'Close',
      guideStep3Desc: 'Choose a folder on this device. Use the reset icon to return to the default downloads folder.',
      guideSpecsTitle: 'Output Presets',
      guideSpecStickerDesc: 'Small enough for everyday chats',
      guideSpecHdDesc: 'More detail and smoother motion',
      guideSpecMp4Desc: 'Direct download, favoring higher bitrates',
      guidePlatformsTitle: 'Universal Compatibility',
      guidePlatformsList: 'WeChat · QQ · Lark · Telegram · Discord · Slack · WhatsApp',
      guideTipsTitle: 'Pro Tips',
      guideTipShift: '+ right-click to skip the extension menu',
      guideTipSingle: 'If a GIF in a carousel or quote post is not recognized, play it first and right-click again.',
      guideTipTruncate: 'Clips longer than 12 seconds are automatically trimmed to the first 12 seconds when converting to GIF for optimal clarity.',
      guidePrivacyTitle: 'Local conversion and privacy',
      guidePrivacyDesc: 'Post IDs, author names and media URLs are cached in memory on X to identify your selection. Video is fetched from X and converted in your browser. No media is sent to the developer. Folder access stays on this device. Chrome can sync language and video preferences.',
    },

    ja: {
      appName: 'X GIF セーバー',

      menuSticker: 'スタンプ用',
      menuHd: '高画質 GIF',
      menuMp4: '元動画 MP4',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4.5 MB',
      badgeMp4: '変換なし',

      fileSuffixSticker: 'sticker',
      fileSuffixHd: 'hd',

      toastResolving: 'メディア URL を解析中…',
      toastQueued: '順番待ち中…',
      toastFetching: '動画を取得中…',
      toastConverting: '{{mode}}を変換中 {{percent}}%',
      toastSaving: 'ダウンロードへ保存中…',
      toastDownloading: 'ダウンロードへ保存中…',
      toastPending: 'ダウンロード中です。進捗は Chrome で確認できます。',
      toastSaved: '保存完了 {{size}}',
      toastSavedTruncated: '保存完了 {{size}}（先頭12秒）',
      toastSavedMp4: 'MP4 を保存しました',
      toastErrorPrefix: 'エラー：',
      errNoMediaUrl: '動画 URL を取得できませんでした。再生または再読込してお試しください',
      errNoEncoder: 'GIF エンコーダーが未準備です。ページを再読込してください',
      errExceedLimit: '圧縮後も容量上限を超えています。「高画質 GIF」または「元動画 MP4」をお試しください',
      errFileTooLarge: '動画が 45 MB を超えています。「元動画 MP4」をご利用ください',
      errFetchFailed: '動画の取得に失敗しました。通信環境をご確認ください',
      errDownloadFailed: '保存に失敗しました。ブラウザのダウンロード権限をご確認ください',
      errDownloadCanceled: 'ダウンロードがキャンセルまたは中断されました',

      popupLangLabel: '表示言語',
      popupLangAuto: 'ブラウザに合わせる',
      popupFolderLabel: '保存先',
      folderDefault: 'ブラウザの既定フォルダ',
      folderChoose: 'フォルダを選択',
      folderChange: '変更',
      folderReset: '既定のフォルダに戻す',
      folderReselect: '再選択',
      folderGrant: '許可',
      folderPrompt: '保存先を記憶しています。「許可」で書き込みを有効にできます。',
      errFolderAccess: '拡張機能でフォルダへのアクセスを許可するか、保存先を変更してください。',
      errFolderWrite: '保存できません。ネットワーク、アクセス権、空き容量を確認してください。',
      popupVideoLabel: '通常動画にも対応',
      popupVideoHint: 'GIF 変換は先頭から最大 12 秒間',
      popupTipGuide: '使い方ガイド',
      popupSaveFailed: '保存できませんでした。再試行してください。',

      guideTitle: '右クリックで保存',
      guideSubtitle: 'X で好きな GIF を右クリックして、保存形式を選びます。',
      guideBackToX: 'X を開く',
      guideLocal: '端末内で変換',
      guidePrivacyLink: 'プライバシー',
      demoSkate: 'スケートボードの形式を表示',
      demoDog: '子犬の形式を表示',
      demoCherries: 'さくらんぼの形式を表示',
      demoStar: '星の形式を表示',
      close: '閉じる',
      guideStep3Desc: '保存先を選択できます。右側のリセットボタンで既定のダウンロード先に戻せます。',
      guideSpecsTitle: '出力フォーマット',
      guideSpecStickerDesc: 'チャットで気軽に使える軽量 GIF',
      guideSpecHdDesc: '細部まで鮮明でなめらかな GIF',
      guideSpecMp4Desc: '高ビットレートの動画を優先して保存',
      guidePlatformsTitle: '幅広いアプリに対応',
      guidePlatformsList: 'WeChat · QQ · LINE · Lark · Telegram · Discord · Slack',
      guideTipsTitle: '便利なヒント',
      guideTipShift: '+ 右クリックで拡張メニューをスキップ',
      guideTipSingle: 'スライドや引用ポストの GIF が認識されない場合は、再生してからもう一度右クリックしてください。',
      guideTipTruncate: '12 秒を超える動画は画質と容量を保つため先頭 12 秒を自動切り出しして GIF 化します。',
      guidePrivacyTitle: 'ローカル変換とプライバシー',
      guidePrivacyDesc: '対象を特定するため、投稿 ID、投稿者名、メディア URL を X のページのメモリに一時保存します。動画は X から取得し、ブラウザ内で変換します。開発者への動画送信はありません。フォルダのアクセス権はこの端末にのみ保存されます。言語と動画の設定は Chrome で同期できます。',
    },

    ko: {
      appName: 'X GIF 도우미',

      menuSticker: '이모티콘용',
      menuHd: '고화질 GIF',
      menuMp4: '원본 MP4',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4.5 MB',
      badgeMp4: '변환 없이',

      fileSuffixSticker: 'sticker',
      fileSuffixHd: 'hd',

      toastResolving: '미디어 주소 확인 중…',
      toastQueued: '대기 중…',
      toastFetching: '원본 영상 가져오는 중…',
      toastConverting: '{{mode}} 변환 중 {{percent}}%',
      toastSaving: '다운로드 폴더에 저장 중…',
      toastDownloading: '다운로드 폴더에 저장 중…',
      toastPending: '다운로드 중입니다. Chrome에서 진행 상황을 확인하세요.',
      toastSaved: '저장 완료 {{size}}',
      toastSavedTruncated: '저장 완료 {{size}} (앞 12초)',
      toastSavedMp4: 'MP4 저장 완료',
      toastErrorPrefix: '실패: ',
      errNoMediaUrl: '미디어 주소를 찾지 못했습니다. 재생 또는 새로고침 후 다시 시도하세요',
      errNoEncoder: 'GIF 인코더가 준비되지 않았습니다. 페이지를 새로고침하세요',
      errExceedLimit: '압축 후에도 용량 제한을 초과합니다. 고화질 GIF 또는 원본 MP4를 이용해 주세요',
      errFileTooLarge: '영상이 45 MB를 초과합니다. 원본 MP4 다운로드를 이용하세요',
      errFetchFailed: '영상을 가져오지 못했습니다. 네트워크 연결을 확인하세요',
      errDownloadFailed: '파일 저장에 실패했습니다. 브라우저 다운로드 권한을 확인하세요',
      errDownloadCanceled: '다운로드가 취소되었거나 중단되었습니다',

      popupLangLabel: '표시 언어',
      popupLangAuto: '브라우저 언어',
      popupFolderLabel: '저장 위치',
      folderDefault: '기본 다운로드 폴더',
      folderChoose: '폴더 선택',
      folderChange: '변경',
      folderReset: '기본 다운로드 폴더로 복원',
      folderReselect: '다시 선택',
      folderGrant: '허용',
      folderPrompt: '폴더가 저장되었습니다. 허용을 눌러 쓰기를 승인하세요.',
      errFolderAccess: '확장 프로그램에서 폴더 접근을 허용하거나 저장 위치를 변경하세요.',
      errFolderWrite: '저장하지 못했습니다. 네트워크, 폴더 권한 및 여유 공간을 확인하세요.',
      popupVideoLabel: '일반 동영상 지원',
      popupVideoHint: 'GIF 변환 시 처음 12초까지 사용',
      popupTipGuide: '사용 가이드',
      popupSaveFailed: '저장하지 못했습니다. 다시 시도하세요.',

      guideTitle: '우클릭으로 저장.',
      guideSubtitle: 'X에서 원하는 GIF를 우클릭한 후 저장 형식을 선택하세요.',
      guideBackToX: 'X 열기',
      guideLocal: '로컬 변환',
      guidePrivacyLink: '개인정보',
      demoSkate: '스케이트보드 형식 미리보기',
      demoDog: '강아지 형식 미리보기',
      demoCherries: '체리 형식 미리보기',
      demoStar: '별 형식 미리보기',
      close: '닫기',
      guideStep3Desc: '기기에 저장할 폴더를 선택하세요. 오른쪽 초기화 버튼으로 기본 다운로드 폴더로 돌아갈 수 있습니다.',
      guideSpecsTitle: '출력 프리셋 안내',
      guideSpecStickerDesc: '채팅에 쓰기 좋은 작은 GIF',
      guideSpecHdDesc: '더 선명하고 부드러운 GIF',
      guideSpecMp4Desc: '비트 전송률이 높은 영상 우선 저장',
      guidePlatformsTitle: '멀티 플랫폼 호환',
      guidePlatformsList: '위챗 · QQ · 카카오톡 · 텔레그램 · 디스코드 · 슬랙',
      guideTipsTitle: '활용 팁',
      guideTipShift: '+ 우클릭으로 확장 메뉴 건너뛰기',
      guideTipSingle: '슬라이드나 인용 게시물에서 GIF가 인식되지 않으면 먼저 재생한 후 다시 우클릭하세요.',
      guideTipTruncate: '12초를 초과하는 영상은 GIF 변환 시 화질과 용량 균형을 위해 앞 12초만 자동 추출합니다.',
      guidePrivacyTitle: '로컬 변환 및 개인정보',
      guidePrivacyDesc: '선택한 동영상을 식별하기 위해 게시물 ID, 작성자 이름, 미디어 링크를 X 페이지 메모리에 임시 저장합니다. 동영상은 X에서 받아 브라우저에서 변환하며 개발자에게 전송하지 않습니다. 폴더 권한은 이 기기에만 저장되며 언어와 동영상 설정은 Chrome에서 동기화할 수 있습니다.',
    },

    es: {
      appName: 'X GIF Saver',

      menuSticker: 'Sticker GIF',
      menuHd: 'GIF HD',
      menuMp4: 'MP4 Original',
      badgeSticker: '≤ 950 KB',
      badgeHd: '≤ 4,5 MB',
      badgeMp4: 'Sin convertir',

      fileSuffixSticker: 'sticker',
      fileSuffixHd: 'hd',

      toastResolving: 'Buscando enlace…',
      toastQueued: 'En cola…',
      toastFetching: 'Descargando vídeo…',
      toastConverting: 'Creando {{mode}} {{percent}}%',
      toastSaving: 'Guardando en Descargas…',
      toastDownloading: 'Guardando en Descargas…',
      toastPending: 'Descarga en curso. Consulta el progreso en Chrome.',
      toastSaved: 'Guardado {{size}}',
      toastSavedTruncated: 'Guardado {{size}} (primeros 12 s)',
      toastSavedMp4: 'MP4 guardado',
      toastErrorPrefix: 'Error: ',
      errNoMediaUrl: 'No se encontró el enlace del vídeo. Reproduce o recarga la página.',
      errNoEncoder: 'Codificador GIF no disponible. Recarga la página e inténtalo de nuevo.',
      errExceedLimit: 'Supera el límite de tamaño tras comprimir. Prueba GIF HD o MP4 Original.',
      errFileTooLarge: 'El vídeo supera 45 MB. Usa «MP4 Original» en su lugar.',
      errFetchFailed: 'Error al descargar el vídeo. Revisa tu conexión.',
      errDownloadFailed: 'Error al guardar el archivo. Revisa los permisos de descarga.',
      errDownloadCanceled: 'Descarga cancelada o interrumpida',

      popupLangLabel: 'Idioma',
      popupLangAuto: 'Según navegador',
      popupFolderLabel: 'Destino',
      folderDefault: 'Descargas del navegador',
      folderChoose: 'Elegir carpeta',
      folderChange: 'Cambiar',
      folderReset: 'Restablecer Descargas',
      folderReselect: 'Volver a elegir',
      folderGrant: 'Permitir',
      folderPrompt: 'Carpeta guardada. Pulsa Permitir para autorizar la escritura.',
      errFolderAccess: 'Permite el acceso o cambia la carpeta en la extensión.',
      errFolderWrite: 'No se pudo guardar. Revisa la red, los permisos y el espacio libre.',
      popupVideoLabel: 'Activar en vídeos',
      popupVideoHint: 'Los GIF usan los primeros 12 segundos',
      popupTipGuide: 'Guía de uso',
      popupSaveFailed: 'No se pudo guardar. Vuelve a intentarlo.',

      guideTitle: 'Clic derecho y listo.',
      guideSubtitle: 'Haz clic derecho en el GIF que quieras de X y elige un formato.',
      guideBackToX: 'Abrir X',
      guideLocal: 'Conversión local',
      guidePrivacyLink: 'Privacidad',
      demoSkate: 'Monopatín · Ver formatos',
      demoDog: 'Perro · Ver formatos',
      demoCherries: 'Cerezas · Ver formatos',
      demoStar: 'Estrella · Ver formatos',
      close: 'Cerrar',
      guideStep3Desc: 'Elige una carpeta del dispositivo. Usa el icono de restablecer para volver a Descargas.',
      guideSpecsTitle: 'Formatos disponibles',
      guideSpecStickerDesc: 'Para compartir en chats y guardar',
      guideSpecHdDesc: 'Más detalle y movimiento más fluido',
      guideSpecMp4Desc: 'Guarda el vídeo con la mayor calidad disponible',
      guidePlatformsTitle: 'Compatibilidad universal',
      guidePlatformsList: 'WeChat · QQ · Telegram · Discord · Slack · WhatsApp',
      guideTipsTitle: 'Consejos útiles',
      guideTipShift: '+ clic derecho para omitir el menú',
      guideTipSingle: 'Si no se reconoce un GIF en un carrusel o una cita, reprodúcelo y vuelve a hacer clic derecho.',
      guideTipTruncate: 'Los clips de más de 12 segundos se recortan automáticamente a los primeros 12 s para equilibrar nitidez y peso.',
      guidePrivacyTitle: 'Conversión local y privacidad',
      guidePrivacyDesc: 'Para identificar el vídeo se guardan temporalmente en memoria los ID de publicaciones, autores y enlaces multimedia de X. El vídeo se descarga de X y se convierte en el navegador sin enviarlo al desarrollador. El acceso a la carpeta se guarda solo en este dispositivo. Chrome puede sincronizar el idioma y la preferencia de vídeo.',
    },
  };

  function normalizeLocale(raw) {
    if (!raw || typeof raw !== 'string') return 'en';
    var s = raw.trim().replace(/_/g, '-').toLowerCase();
    if (!s || s === 'auto') return 'en';
    if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s.indexOf('zh-hant') === 0 || s.indexOf('zh-tw-') === 0 || s.indexOf('zh-hk-') === 0) {
      return 'zh-TW';
    }
    if (s === 'zh' || s.indexOf('zh-') === 0) {
      return 'zh-CN';
    }
    if (s === 'ja' || s.indexOf('ja-') === 0) {
      return 'ja';
    }
    if (s === 'ko' || s.indexOf('ko-') === 0) {
      return 'ko';
    }
    if (s === 'es' || s.indexOf('es-') === 0) {
      return 'es';
    }
    return 'en';
  }

  function detectBrowserLocale() {
    var uiLang = '';
    try {
      if (typeof chrome !== 'undefined' && chrome && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function') {
        uiLang = chrome.i18n.getUILanguage() || '';
      }
    } catch (_) {
      // ignore
    }
    if (!uiLang) {
      try {
        if (typeof navigator !== 'undefined' && navigator) {
          uiLang = navigator.language || (Array.isArray(navigator.languages) && navigator.languages[0]) || '';
        }
      } catch (_) {
        // ignore
      }
    }
    return normalizeLocale(uiLang);
  }

  function resolveLocale(pref) {
    if (!pref || typeof pref !== 'string' || pref.trim().toLowerCase() === 'auto') {
      return detectBrowserLocale();
    }
    return normalizeLocale(pref);
  }

  function t(key, params, localePref) {
    var vars = params;
    var pref = localePref;
    if (typeof params === 'string' && localePref === undefined) {
      pref = params;
      vars = null;
    }
    var loc = resolveLocale(pref);
    var dict = MESSAGES[loc] || MESSAGES.en;
    var template = Object.prototype.hasOwnProperty.call(dict, key)
      ? dict[key]
      : (Object.prototype.hasOwnProperty.call(MESSAGES.en, key) ? MESSAGES.en[key] : String(key));

    if (!vars || typeof vars !== 'object') {
      return template;
    }
    return template.replace(/\{\{(\w+)\}\}/g, function (match, name) {
      if (Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null) {
        return String(vars[name]);
      }
      return match;
    });
  }

  var api = {
    LANGUAGES: LANGUAGES,
    SUPPORTED_LOCALES: SUPPORTED_LOCALES,
    MESSAGES: MESSAGES,
    normalizeLocale: normalizeLocale,
    resolveLocale: resolveLocale,
    t: t,
  };

  if (typeof window !== 'undefined') window.__XGifI18n = api;
  if (typeof self !== 'undefined') self.__XGifI18n = api;
  if (root && typeof root === 'object') root.__XGifI18n = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));
