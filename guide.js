'use strict';

(() => {
  const i18n = globalThis.__XGifI18n;
  const langSelect = document.getElementById('guideLangSelect');
  const privacy = document.getElementById('privacy');
  const sheet = document.querySelector('.sheet');
  const menu = document.getElementById('demoMenu');
  const formats = [...document.querySelectorAll('.formats details')];
  let selectedTile = null;
  let language = 'auto';
  let folder = '';

  const tr = (key) => i18n.t(key, null, language);
  const updateFolder = globalThis.__XGifFolder.mount(tr);

  function renderPage() {
    dismissExample();
    document.documentElement.lang = i18n.resolveLocale(language);
    document.title = tr('popupTipGuide') + ' · ' + tr('appName');
    for (const el of document.querySelectorAll('[data-text]')) {
      el.textContent = tr(el.dataset.text);
    }
    for (const el of document.querySelectorAll('[data-label]')) {
      el.setAttribute('aria-label', tr(el.dataset.label));
    }
    updateFolder(folder);
    langSelect.setAttribute('aria-label', tr('popupLangLabel'));
    langSelect.replaceChildren(...i18n.LANGUAGES.map(({ label, code }) =>
      new Option(code === 'auto' ? tr('popupLangAuto') : label, code)
    ));
    langSelect.value = language;
  }

  async function loadSettings() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      if (res?.ok) {
        language = res.settings.language;
        folder = res.settings.subFolder;
      }
    } catch (_) {
      // Local previews can render the guide without extension APIs.
    }
    renderPage();
  }

  langSelect.addEventListener('change', async () => {
    language = langSelect.value;
    renderPage();
    if (!globalThis.chrome?.runtime?.sendMessage) return;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: { language } });
      if (!res?.ok) await loadSettings();
    } catch (_) {
      await loadSettings();
    }
  });

  globalThis.chrome?.storage?.onChanged.addListener((changes, area) => {
    if (area !== 'session' && (changes.pendingSettings || changes.language || changes.subFolder)) {
      loadSettings();
    }
  });

  function showFormat(active) {
    for (const item of formats) item.open = item === active;
  }

  for (const item of formats) {
    item.addEventListener('toggle', () => {
      if (item.open) showFormat(item);
    });
  }

  // The guide previews the same menu as X. Only the X content script starts downloads.
  function dismissExample(restoreFocus = false) {
    if (!selectedTile) return;
    selectedTile.setAttribute('aria-expanded', 'false');
    if (restoreFocus) selectedTile.focus({ preventScroll: true });
    selectedTile = null;
    menu.hidden = true;
    menu.replaceChildren();
  }

  function preview(event) {
    const tile = event.target.closest('.tile');
    if (!tile || event.shiftKey) return;
    event.preventDefault();
    const wasOpen = selectedTile === tile;
    dismissExample();
    if (wasOpen) return;

    selectedTile = tile;
    tile.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    const host = document.createElement('div');
    menu.appendChild(host);
    const panel = window.__XGifMenu.mount(host, tr);
    panel.setAttribute('aria-label', tr('guideSpecsTitle'));
    const bounds = sheet.getBoundingClientRect();
    const rect = tile.getBoundingClientRect();
    // Show the example next to the sticker, leaving the selected subject visible.
    const x = rect.left - bounds.left < bounds.width / 2
      ? rect.right - bounds.left - 18
      : rect.left - bounds.left - panel.offsetWidth + 18;
    const y = rect.top - bounds.top + rect.height / 2 - panel.offsetHeight / 2;
    menu.style.left = Math.max(0, Math.min(x, bounds.width - panel.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, bounds.height - panel.offsetHeight)) + 'px';

    panel.addEventListener('click', (ev) => {
      const mode = ev.target.closest('[data-mode]')?.dataset.mode;
      const item = formats.find((el) => el.dataset.mode === mode);
      if (!item) return;
      dismissExample();
      showFormat(item);
      item.querySelector('summary').focus({ preventScroll: true });
      item.scrollIntoView({ block: 'nearest' });
    });
    if (event.detail === 0 && event.type === 'click') panel.firstElementChild.focus();
  }

  sheet.addEventListener('click', preview);
  sheet.addEventListener('contextmenu', preview);
  document.addEventListener('pointerdown', (ev) => {
    if (!menu.contains(ev.target) && !ev.target.closest('.tile')) dismissExample();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') dismissExample(true);
  });
  document.addEventListener('focusin', (ev) => {
    if (!menu.contains(ev.target) && !sheet.contains(ev.target)) dismissExample();
  });
  window.addEventListener('resize', () => dismissExample());

  document.getElementById('privacyBtn').addEventListener('click', () => privacy.showModal());
  privacy.addEventListener('click', (ev) => {
    if (ev.target !== privacy) return;
    const r = privacy.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) privacy.close();
  });
  function openLinkedDetails() {
    if (['#privacy', '#platforms', '#tips'].includes(location.hash) && !privacy.open) privacy.showModal();
  }
  window.addEventListener('hashchange', openLinkedDetails);
  loadSettings().then(openLinkedDetails);
})();
