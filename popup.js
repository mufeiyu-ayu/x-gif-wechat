'use strict';

(function () {
  const i18n = globalThis.__XGifI18n || null;

  const appNameText = document.getElementById('appNameText');
  const guideBtn = document.getElementById('guideBtn');
  const videoHint = document.getElementById('videoHint');
  const langLabel = document.getElementById('langLabel');
  const langSelect = document.getElementById('langSelect');
  const folderLabel = document.getElementById('folderLabel');
  const videoLabel = document.getElementById('videoLabel');
  const enableOnVideosToggle = document.getElementById('enableOnVideosToggle');

  const FALLBACK_LANGUAGES = [
    { code: 'auto', label: '跟随浏览器' },
    { code: 'zh-CN', label: '简体中文' },
    { code: 'zh-TW', label: '繁體中文' },
    { code: 'en', label: 'English' },
    { code: 'ja', label: '日本語' },
    { code: 'ko', label: '한국어' },
    { code: 'es', label: 'Español' },
  ];

  let currentLangPref = 'auto';
  const updateFolder = globalThis.__XGifFolder.mount(tr);

  function tr(key, fallback) {
    if (i18n && typeof i18n.t === 'function') {
      const val = i18n.t(key, null, currentLangPref);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function renderLanguageOptions() {
    const langs = i18n && Array.isArray(i18n.LANGUAGES) ? i18n.LANGUAGES : FALLBACK_LANGUAGES;
    langSelect.innerHTML = '';
    for (const item of langs) {
      const opt = document.createElement('option');
      opt.value = item.code;
      opt.textContent =
        item.code === 'auto' ? tr('popupLangAuto', item.label || '跟随浏览器') : item.label;
      langSelect.appendChild(opt);
    }
    langSelect.value = currentLangPref;
  }

  function renderTexts(legacyFolder) {
    const resolved =
      i18n && typeof i18n.resolveLocale === 'function'
        ? i18n.resolveLocale(currentLangPref)
        : 'zh-CN';
    document.documentElement.lang = resolved;

    const appName = tr('appName', 'X 单 GIF 助手');
    document.title = appName;
    appNameText.textContent = appName;

    const tipGuide = tr('popupTipGuide', '使用指南');
    guideBtn.title = tipGuide;
    guideBtn.setAttribute('aria-label', tipGuide);

    guideBtn.querySelector('span').textContent = tipGuide;
    videoHint.textContent = tr('popupVideoHint', '转 GIF 时最多截取前 12 秒');

    langLabel.textContent = tr('popupLangLabel', '语言');
    folderLabel.textContent = tr('popupFolderLabel', '下载目录');
    videoLabel.textContent = tr('popupVideoLabel', '短视频转 GIF');

    renderLanguageOptions();
    updateFolder(legacyFolder);
  }

  async function savePartial(partial) {
    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_SETTINGS',
      settings: partial,
    });
    if (!res || !res.ok) {
      throw new Error(res?.error || '保存失败');
    }
    return res.settings || {};
  }

  async function loadSettings() {
    let folder;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      const settings = res && res.ok && res.settings ? res.settings : {};
      currentLangPref = typeof settings.language === 'string' ? settings.language : 'auto';
      folder = settings.subFolder || '';
      enableOnVideosToggle.checked =
        typeof settings.enableOnVideos === 'boolean' ? settings.enableOnVideos : false;
    } catch (_) {
      // Leave current edits intact if a background read failed.
    }
    renderTexts(folder);
  }

  guideBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('guide.html') });
  });

  langSelect.addEventListener('change', async () => {
    const nextLang = langSelect.value || 'auto';
    currentLangPref = nextLang;
    renderTexts();
    try {
      const saved = await savePartial({ language: nextLang });
      currentLangPref = typeof saved.language === 'string' ? saved.language : nextLang;
      renderTexts();
    } catch (_) {
      await loadSettings();
    }
  });

  enableOnVideosToggle.addEventListener('change', async () => {
    const checked = enableOnVideosToggle.checked;
    try {
      const saved = await savePartial({ enableOnVideos: checked });
      enableOnVideosToggle.checked = Boolean(saved.enableOnVideos);
    } catch (_) {
      enableOnVideosToggle.checked = !checked;
    }
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session') return;
      if (changes.pendingSettings || changes.language || changes.subFolder || changes.enableOnVideos) {
        loadSettings();
      }
    });
  }

  loadSettings();
})();
