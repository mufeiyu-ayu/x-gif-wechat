(() => {
  'use strict';

  if (window.__XGifContentLoaded) return;
  window.__XGifContentLoaded = true;

  const MENU_HOST_ID = 'x-gif-wechat-menu-host';
  const TOAST_HOST_ID = 'x-gif-wechat-toast-host';
  const B1_WAIT_MS = 120;
  const LATE_MENU_WAIT_MS = 700;
  const POINTER_HIT_TTL_MS = 350;
  const QUERY_TIMEOUT_MS = 800;
  const PRESET_MAX_BYTES = {
    sticker: 950 * 1024,
    hd: Math.floor(4.5 * 1024 * 1024),
  };

  let settings = { enableOnVideos: false, language: 'auto' };
  let lastPointerHit = null;
  let activeMenuCleanup = null;
  let menuOpenSeq = 0;
  let reqSeq = 0;
  let toastSeq = 0;
  const actionQueue = [];
  let isActionRunning = false;

  /** @type {Map<string, { resolve: Function, timer: number }>} */
  const pendingQueries = new Map();

  // ---- i18n Helper (window.__XGifI18n with safe fallback) ----
  const FALLBACK_MESSAGES = {
    menuSticker: '表情包',
    menuHd: '高清动图',
    menuMp4: '原画 MP4',
    badgeSticker: '≤ 950 KB',
    badgeHd: '≤ 4.5 MB',
    badgeMp4: '不转码',
    fileSuffixSticker: 'sticker',
    fileSuffixHd: 'hd',
    toastResolving: '正在解析视频...',
    toastFetching: '正在下载视频...',
    toastConverting: '正在压缩{{mode}} {{percent}}%',
    toastSaving: '正在保存...',
    toastDownloading: '正在保存到下载目录...',
    toastQueued: '排队等待中...',
    toastSaved: '已保存 {{size}}',
    toastSavedTruncated: '已保存 {{size}} (已截12s)',
    toastSavedMp4: '已保存原画 MP4',
    toastPending: '下载仍在进行，请查看浏览器下载记录',
    toastErrorPrefix: '处理失败',
    errNoMediaUrl: '未解析到视频地址，请播放或刷新重试',
    errNoEncoder: '编码器未就绪，请刷新页面重试',
    errFetchFailed: '下载视频失败',
    errDownloadFailed: '保存文件失败',
    errDownloadCanceled: '下载被取消或中断',
    errExceedLimit: '压缩后仍超出体积上限，建议改用高清动图或原画 MP4',
  };

  function tr(key, params) {
    try {
      const i18n = window.__XGifI18n;
      if (i18n && typeof i18n.t === 'function') {
        const res = i18n.t(key, params, settings.language);
        if (typeof res === 'string' && res) return res;
      }
    } catch (_) {}
    let tpl = FALLBACK_MESSAGES[key] || key;
    if (params && typeof params === 'object') {
      tpl = tpl.replace(/\{\{(\w+)\}\}/g, (_, k) =>
        params[k] !== undefined && params[k] !== null ? String(params[k]) : ''
      );
    }
    return tpl;
  }

  // Read the same effective settings as downloads, including unsynced local edits.
  async function loadSettings() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      if (res?.ok) settings = res.settings;
    } catch (_) {}
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') return;
    if (changes.pendingSettings || changes.enableOnVideos || changes.language) loadSettings();
  });
  loadSettings();

  // ---- MAIN World Query Bridge ----
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = event.data;
    if (
      !msg ||
      typeof msg !== 'object' ||
      msg.source !== 'x-gif-inject' ||
      msg.type !== 'QUERY_MEDIA_RESULT' ||
      typeof msg.reqId !== 'string' ||
      !msg.reqId
    ) {
      return;
    }
    const pending = pendingQueries.get(msg.reqId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingQueries.delete(msg.reqId);
    const validData =
      msg.ok === true && msg.data && typeof msg.data === 'object' && typeof msg.data.mp4Url === 'string'
        ? msg.data
        : null;
    pending.resolve(validData);
  });

  function queryMainWorldMedia(hit) {
    return new Promise((resolve) => {
      const reqId = `xgif_${Date.now()}_${++reqSeq}`;
      const probeEl = hit.playerContainer && hit.playerContainer.isConnected
        ? hit.playerContainer
        : (hit.video && hit.video.isConnected ? hit.video : null);

      if (probeEl) {
        try {
          probeEl.setAttribute('data-xgif-probe-id', reqId);
        } catch (_) {}
      }

      const cleanupAttr = () => {
        if (probeEl && probeEl.isConnected) {
          try {
            if (probeEl.getAttribute('data-xgif-probe-id') === reqId) {
              probeEl.removeAttribute('data-xgif-probe-id');
            }
          } catch (_) {}
        }
      };

      const timer = window.setTimeout(() => {
        pendingQueries.delete(reqId);
        cleanupAttr();
        resolve(null);
      }, QUERY_TIMEOUT_MS);

      pendingQueries.set(reqId, {
        timer,
        resolve: (data) => {
          cleanupAttr();
          resolve(data);
        },
      });

      window.postMessage(
        {
          source: 'x-gif-content',
          type: 'QUERY_MEDIA',
          reqId,
          tweetId: hit.tweetMeta.tweetId || '',
          isQuoted: Boolean(hit.tweetMeta.isQuoted),
          poster: hit.poster || '',
          mediaIndex: hit.tweetMeta.mediaIndex,
          videoIndex: hit.tweetMeta.videoIndex,
          videoCount: hit.tweetMeta.videoCount,
          directSrc: hit.directSrc,
          probeId: probeEl ? reqId : '',
        },
        window.location.origin
      );
    });
  }

  // ---- Single-Media Precision Hit Detection (Scheme C) ----
  function isPointInRect(x, y, rect, tolerance = 2) {
    return (
      rect &&
      rect.width > 16 &&
      rect.height > 16 &&
      x >= rect.left - tolerance &&
      x <= rect.right + tolerance &&
      y >= rect.top - tolerance &&
      y <= rect.bottom + tolerance
    );
  }

  function getDirectVideoSrc(video) {
    if (!video) return '';
    const candidates = [video.currentSrc, video.src];
    const sourceEl = video.querySelector('source[src]');
    if (sourceEl) candidates.push(sourceEl.getAttribute('src') || '');
    for (const c of candidates) {
      if (c && typeof c === 'string' && c.trim()) return c.trim();
    }
    return '';
  }

  function getVideoPoster(video, container) {
    if (video && video.poster) return video.poster;
    if (container) {
      const img = container.querySelector('img[src*="twimg.com"]');
      if (img && img.src) return img.src;
    }
    return '';
  }

  function detectIsLikelyGif(video, container, directSrc, poster) {
    // 1. Definite GIF CDN URLs
    if (/video\.twimg\.com\/tweet_video\//i.test(directSrc)) return true;
    if (/pbs\.twimg\.com\/tweet_video_thumb\//i.test(poster)) return true;

    // 2. Definite regular video CDN URLs (reject before loop && muted heuristic)
    if (/video\.twimg\.com\/(?:ext_tw_video|amplify_video)\//i.test(directSrc)) return false;
    if (/pbs\.twimg\.com\/(?:ext_tw_video_thumb|amplify_video_thumb)\//i.test(poster)) return false;

    // 3. Broaden DOM inspection up to videoComponent (GIF badge may sit outside videoPlayer)
    const searchRoot =
      (container && container.closest && container.closest('[data-testid="videoComponent"]')) ||
      container;

    if (searchRoot) {
      const containerAria = ((container && container.getAttribute && container.getAttribute('aria-label')) || '').toLowerCase();
      const rootAria = ((searchRoot.getAttribute && searchRoot.getAttribute('aria-label')) || '').toLowerCase();
      if (containerAria.includes('gif') || rootAria.includes('gif')) return true;

      // Check for X's small "GIF" badge label inside this single videoComponent/videoPlayer
      const spans = searchRoot.querySelectorAll('span, div[dir="ltr"]');
      for (let i = 0; i < spans.length && i < 32; i++) {
        const text = (spans[i].textContent || '').trim();
        if (text === 'GIF' && spans[i].children.length === 0) return true;
      }

      // Check video properties: GIFs loop silently without audio controls or timeline scrubber
      if (video && video.loop && video.muted) {
        const hasAudioOrScrubber = searchRoot.querySelector(
          '[role="slider"], [aria-label*="Audio"], [aria-label*="Mute"], [aria-label*="Unmute"], [aria-label*="音量"], [aria-label*="静音"]'
        );
        if (!hasAudioOrScrubber) return true;
      }
    }

    return false;
  }

  function parseStatusHref(href) {
    if (!href) return null;
    const m = href.match(/^\/([^/?#]+)\/status\/(\d+)(?:\/(photo|video)\/(\d+))?/i);
    if (!m) return null;
    return {
      screenName: m[1] === 'i' ? '' : m[1],
      tweetId: m[2],
      mediaIndex: m[4] ? Math.max(0, parseInt(m[4], 10) - 1) : null,
    };
  }

  function findQuoteCardAncestor(container, article) {
    if (!container || !article) return null;
    let cur = container.parentElement;
    while (cur && cur !== article) {
      if (cur.getAttribute('role') === 'link' && cur.querySelector('[data-testid="User-Name"]')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function extractScreenNameFromRoot(root, excludeSubtree) {
    if (!root) return '';
    const userNameBlocks = root.querySelectorAll('[data-testid="User-Name"]');
    for (let i = 0; i < userNameBlocks.length; i++) {
      const block = userNameBlocks[i];
      if (excludeSubtree && excludeSubtree.contains(block)) continue;
      const text = block.textContent || '';
      const handleMatch = text.match(/@([A-Za-z0-9_]{1,20})/);
      if (handleMatch) return handleMatch[1];
    }
    return '';
  }

  function extractTweetMeta(video, container) {
    const meta = {
      tweetId: '',
      screenName: '',
      isQuoted: false,
      mediaIndex: null,
      videoIndex: null,
      videoCount: null,
    };

    // Case 1: Lightbox modal (/user/status/{id}/photo/{k} or /video/{k})
    const inModal = Boolean(
      container &&
      (container.closest('[aria-modal="true"]') || container.closest('[data-testid="swipe-to-dismiss"]'))
    );
    const pathMeta = parseStatusHref(window.location.pathname);
    if (inModal && pathMeta) {
      meta.tweetId = pathMeta.tweetId;
      meta.screenName = pathMeta.screenName;
      meta.mediaIndex = pathMeta.mediaIndex;
      meta.videoIndex = null;
      return meta;
    }

    // Case 2: Standard tweet article (distinguishing main tweet vs nested Quote Tweet)
    const article = (container || video).closest('article[data-testid="tweet"]');
    if (!article) {
      if (pathMeta) {
        meta.tweetId = pathMeta.tweetId;
        meta.screenName = pathMeta.screenName;
      }
      return meta;
    }

    const quoteCard = findQuoteCardAncestor(container || video, article);
    const scopeRoot = quoteCard || article;
    meta.isQuoted = false;

    // Find nested quote cards inside main article so we don't confuse them with main tweet links/videos
    const nestedQuoteCards = Array.from(article.querySelectorAll('div[role="link"]')).filter((el) =>
      Boolean(el.querySelector('[data-testid="User-Name"]'))
    );
    const isInsideNestedQuote = (node) => nestedQuoteCards.some((qc) => qc.contains(node));

    // Extract main article tweetId first (useful even when inside a Quote Tweet whose own link is missing)
    let mainTweetMeta = null;
    const statusLinks = article.querySelectorAll('a[href*="/status/"]');
    for (let i = 0; i < statusLinks.length; i++) {
      const a = statusLinks[i];
      if (isInsideNestedQuote(a)) continue;
      if (a.querySelector('time')) {
        mainTweetMeta = parseStatusHref(a.getAttribute('href') || '');
        if (mainTweetMeta) break;
      }
    }
    if (!mainTweetMeta && pathMeta && article.getAttribute('tabindex') === '-1') {
      mainTweetMeta = pathMeta;
    }

    if (quoteCard) {
      // Look for a direct status link inside the quote card
      const qLinks = quoteCard.querySelectorAll('a[href*="/status/"]');
      for (let i = 0; i < qLinks.length; i++) {
        const parsed = parseStatusHref(qLinks[i].getAttribute('href') || '');
        if (parsed && (!mainTweetMeta || parsed.tweetId !== mainTweetMeta.tweetId)) {
          meta.tweetId = parsed.tweetId;
          meta.screenName = parsed.screenName;
          break;
        }
      }
      if (!meta.screenName) {
        meta.screenName = extractScreenNameFromRoot(quoteCard, null);
      }
      // Only set isQuoted=true when falling back to outer mainTweetMeta.tweetId so inject.js hops once
      if (!meta.tweetId && mainTweetMeta) {
        meta.tweetId = mainTweetMeta.tweetId;
        meta.isQuoted = true;
      }
    } else {
      if (mainTweetMeta) {
        meta.tweetId = mainTweetMeta.tweetId;
        meta.screenName = mainTweetMeta.screenName;
      }
      if (!meta.screenName) {
        meta.screenName = extractScreenNameFromRoot(article, nestedQuoteCards[0] || null);
      }
    }

    // Compute exact videoIndex within this tweet's own scope (excluding nested quote tweets)
    const ownVideoComponents = Array.from(scopeRoot.querySelectorAll('[data-testid="videoComponent"]')).filter(
      (vc) => (quoteCard ? true : !isInsideNestedQuote(vc))
    );
    const targetVc = (container && container.closest('[data-testid="videoComponent"]')) || null;
    if (targetVc && ownVideoComponents.length > 0) {
      const idx = ownVideoComponents.indexOf(targetVc);
      if (idx >= 0) {
        meta.videoCount = ownVideoComponents.length;
        meta.videoIndex = idx;
        return meta;
      }
    }

    const ownVideos = Array.from(scopeRoot.querySelectorAll('video')).filter((v) =>
      quoteCard ? true : !isInsideNestedQuote(v)
    );
    const vIdx = ownVideos.indexOf(video);
    meta.videoCount = ownVideos.length;
    meta.videoIndex = vIdx >= 0 ? vIdx : null;

    return meta;
  }

  const BLOCKING_OVERLAY_SELECTOR =
    '[role="menu"], [data-testid="Dropdown"], [data-testid="mask"], [data-testid="sheetDialog"], [data-testid="confirmationSheetDialog"], [role="alertdialog"], [role="dialog"], [aria-modal="true"]';

  function detectMediaTargetAtPoint(x, y) {
    const playerSelector = '[data-testid="videoPlayer"], [data-testid="videoComponent"]';
    let video = null;
    let playerContainer = null;

    // Hit-test the foremost player before its enclosing dialog. A video with
    // pointer-events:none is absent from elementsFromPoint but still has a rect.
    for (const el of document.elementsFromPoint(x, y)) {
      if (el.id === MENU_HOST_ID || el.id === TOAST_HOST_ID || el.matches(BLOCKING_OVERLAY_SELECTOR)) {
        return null;
      }
      const candidate = el.closest(playerSelector);
      if (el.tagName === 'VIDEO' && isPointInRect(x, y, el.getBoundingClientRect())) {
        video = el;
        playerContainer = candidate || el.parentElement;
        break;
      }
      if (!candidate || !isPointInRect(x, y, candidate.getBoundingClientRect())) continue;
      const hits = Array.from(candidate.querySelectorAll('video')).filter((v) => {
        if (!isPointInRect(x, y, v.getBoundingClientRect(), 0)) return false;
        const style = getComputedStyle(v);
        return style.visibility !== 'hidden' && style.opacity !== '0';
      });
      if (hits.length !== 1) return null;
      video = hits[0];
      playerContainer = candidate;
      break;
    }
    if (!video) return null;

    const directSrc = getDirectVideoSrc(video);
    const poster = getVideoPoster(video, playerContainer);
    const isLikelyGif = detectIsLikelyGif(video, playerContainer, directSrc, poster);
    const tweetMeta = extractTweetMeta(video, playerContainer || video);

    return {
      video,
      playerContainer,
      rect: video.getBoundingClientRect(),
      clientX: x,
      clientY: y,
      directSrc,
      poster,
      isLikelyGif,
      tweetMeta,
    };
  }

  // ---- 4-Level MP4 Direct URL Resolution ----
  function extractMediaIdFromUrl(url) {
    if (!url) return '';
    const m1 = url.match(/\/tweet_video\/([^.?/#]+)/i);
    if (m1) return m1[1];
    const m2 = url.match(/\/(?:ext_tw_video|amplify_video)\/(\d+)/i);
    if (m2) return m2[1];
    return '';
  }

  function isMp4Url(url) {
    return typeof url === 'string' &&
      /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:[?#]|$)/i.test(url) &&
      !/\/(?:pl|seg|segments)\/|\/init\.mp4(?:[?#]|$)/i.test(url.split(/[?#]/)[0]);
  }

  async function resolveMp4Url(hit, mode) {
    if (!isHitStillMounted(hit)) return null;
    const { tweetId, screenName } = hit.tweetMeta;
    const direct = isMp4Url(hit.directSrc) ? hit.directSrc : '';
    const gifThumb = hit.poster.match(/^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([\w-]+)/i);
    const videoThumb = hit.poster.match(/^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video_thumb|amplify_video_thumb)\/(\d+)/i);
    const posterId = gifThumb?.[1] || videoThumb?.[1] || '';
    const directId = extractMediaIdFromUrl(direct);
    const expectedId = posterId || directId;
    const matches = (url) => isMp4Url(url) &&
      (!expectedId || extractMediaIdFromUrl(url) === expectedId) &&
      (!gifThumb || /\/tweet_video\//i.test(url)) &&
      (!videoThumb || !/\/tweet_video\//i.test(url));

    // Use a full rendition of this media for MP4, not the preview currently playing.
    // The GIF thumbnail also identifies its MP4 when the player is using a blob URL.
    if (mode === 'mp4' || (!gifThumb && !matches(direct))) {
      const mainData = await queryMainWorldMedia(hit);
      if (mainData) {
        const chosen = mode === 'mp4' ? mainData.mp4Url : mainData.gifMp4Url || mainData.mp4Url;
        if (matches(chosen)) {
          return {
            url: chosen,
            screenName: (typeof mainData.screenName === 'string' && mainData.screenName) || screenName,
            tweetId: /^\d+$/.test(mainData.tweetId) ? mainData.tweetId : tweetId,
            mediaId: extractMediaIdFromUrl(chosen) || mainData.idStr,
            isGif: mainData.type === 'animated_gif' || /\/tweet_video\//i.test(chosen),
          };
        }
      }
    }
    const url = matches(direct) ? direct :
      (gifThumb ? 'https://video.twimg.com/tweet_video/' + posterId + '.mp4' : '');
    if (!url) return null;
    return { url, screenName, tweetId, mediaId: expectedId, isGif: /\/tweet_video\//i.test(url) };
  }

  // ---- Filename & Formatting Utilities ----
  function sanitizeSegment(str, fallback) {
    const cleaned = String(str || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '')
      .replace(/^\.+|\.+$/g, '')
      .trim()
      .slice(0, 48);
    return cleaned || fallback;
  }

  function buildFilename(resolved, mode) {
    const user = sanitizeSegment(resolved.screenName, 'x');
    const id = sanitizeSegment([resolved.tweetId, resolved.mediaId].filter(Boolean).join('_'), String(Date.now()));
    if (mode === 'sticker') {
      const suffix = sanitizeSegment(tr('fileSuffixSticker'), 'sticker');
      return `${user}_${id}_${suffix}.gif`;
    }
    if (mode === 'hd') {
      const suffix = sanitizeSegment(tr('fileSuffixHd'), 'hd');
      return `${user}_${id}_${suffix}.gif`;
    }
    return `${user}_${id}.mp4`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function base64ToUint8Array(base64) {
    const bin = atob(base64);
    const len = bin.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function sendRuntimeMessage(payload, fallbackErrKey) {
    return new Promise((resolve, reject) => {
      const fallbackMsg = tr(fallbackErrKey || 'errFetchFailed');
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          reject(new Error(fallbackMsg));
          return;
        }
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            const msg = chrome.runtime.lastError.message || '';
            reject(new Error(msg && !msg.includes('Extension context invalidated') ? msg : fallbackMsg));
            return;
          }
          resolve(response);
        });
      } catch (_) {
        reject(new Error(fallbackMsg));
      }
    });
  }

  // ---- Theme Detection (Light / Dim / Dark) & Apple Material Tokens ----
  function detectXTheme() {
    try {
      const bg = window.getComputedStyle(document.body).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma > 180) return 'light';
        if (b > r + 10) return 'dim';
        return 'dark';
      }
    } catch (_) {}
    return 'dark';
  }

  function getThemePalette(theme) {
    if (theme === 'light') {
      return {
        glassBg: 'rgba(255, 255, 255, 0.78)',
        solidBg: 'rgba(255, 255, 255, 0.97)',
        border: 'rgba(15, 20, 25, 0.09)',
        contrastBorder: 'rgba(15, 20, 25, 0.32)',
        innerHighlight: 'rgba(255, 255, 255, 0.92)',
        shadow: '0 12px 32px rgba(15, 20, 25, 0.14), 0 2px 6px rgba(15, 20, 25, 0.06)',
        text: '#1d1d1f',
        subtext: '#6e6e73',
        track: 'rgba(15, 20, 25, 0.09)',
      };
    }
    if (theme === 'dim') {
      return {
        glassBg: 'rgba(24, 36, 48, 0.78)',
        solidBg: 'rgba(22, 34, 46, 0.97)',
        border: 'rgba(255, 255, 255, 0.13)',
        contrastBorder: 'rgba(255, 255, 255, 0.34)',
        innerHighlight: 'rgba(255, 255, 255, 0.14)',
        shadow: '0 14px 36px rgba(0, 0, 0, 0.44), 0 2px 8px rgba(0, 0, 0, 0.24)',
        text: '#f5f5f7',
        subtext: '#98a6b3',
        track: 'rgba(255, 255, 255, 0.14)',
      };
    }
    return {
      glassBg: 'rgba(26, 26, 30, 0.78)',
      solidBg: 'rgba(22, 22, 26, 0.97)',
      border: 'rgba(255, 255, 255, 0.15)',
      contrastBorder: 'rgba(255, 255, 255, 0.38)',
      innerHighlight: 'rgba(255, 255, 255, 0.16)',
      shadow: '0 14px 36px rgba(0, 0, 0, 0.62), 0 2px 8px rgba(0, 0, 0, 0.36)',
      text: '#f5f5f7',
      subtext: '#98989d',
      track: 'rgba(255, 255, 255, 0.14)',
    };
  }

  // ---- Apple HUD Glass Capsule Toast Stack (Shadow DOM, Bottom-Right, Concurrent-Safe) ----
  let toastShadow = null;
  let toastStyleEl = null;
  let toastTheme = null;
  let toastStackEl = null;
  /** @type {Map<number, { el: HTMLElement, timer: number, removeTimer: number }>} */
  const toastTasks = new Map();
  const MAX_TOAST_CARDS = 5;

  const HUD_SHARED_DEFS = `<svg style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="xgifHudSpinGrad" x1="0" y1="0" x2="20" y2="20" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#32ADE6"/>
        <stop offset="55%" stop-color="#007AFF"/>
        <stop offset="100%" stop-color="#5856D6"/>
      </linearGradient>
      <linearGradient id="xgifHudOkGrad" x1="2" y1="2" x2="18" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#34C759"/>
        <stop offset="100%" stop-color="#00C7BE"/>
      </linearGradient>
      <linearGradient id="xgifHudErrGrad" x1="2" y1="2" x2="18" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FF5E57"/>
        <stop offset="100%" stop-color="#FF3B30"/>
      </linearGradient>
    </defs>
  </svg>`;

  const HUD_ICONS = {
    working: `<svg class="hud-spin" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="7.2" stroke="currentColor" stroke-opacity="0.16" stroke-width="2.2"/>
      <path d="M10 2.8A7.2 7.2 0 0 1 17.2 10" stroke="url(#xgifHudSpinGrad)" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`,
    success: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8.5" fill="url(#xgifHudOkGrad)"/>
      <path d="M6.4 10.2L8.9 12.7L13.8 7.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
    error: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8.5" fill="url(#xgifHudErrGrad)"/>
      <path d="M10 6.2V10.6" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      <circle cx="10" cy="13.5" r="1.15" fill="#ffffff"/>
    </svg>`,
  };

  function buildToastStyles(palette) {
    return `
      * { box-sizing: border-box; }
      .stack {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
      }
      .toast {
        pointer-events: auto;
        min-width: 212px;
        max-width: 316px;
        padding: 10px 13px;
        border-radius: 16px;
        background: ${palette.glassBg};
        color: ${palette.text};
        border: 1px solid ${palette.border};
        box-shadow: ${palette.shadow}, inset 0 0.5px 0 ${palette.innerHighlight};
        backdrop-filter: saturate(180%) blur(20px);
        -webkit-backdrop-filter: saturate(180%) blur(20px);
        font-size: 13px;
        line-height: 1.35;
        letter-spacing: -0.006em;
        transform-origin: bottom right;
        animation: xgifHudIn 230ms cubic-bezier(0.22, 1, 0.36, 1) both;
        transition: opacity 160ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .toast.leaving {
        opacity: 0;
        transform: translateY(6px) scale(0.96);
        pointer-events: none;
      }
      .row {
        display: flex;
        align-items: center;
        gap: 9px;
      }
      .icon {
        width: 20px;
        height: 20px;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: ${palette.text};
      }
      .hud-spin {
        animation: xgifSpin 0.85s linear infinite;
      }
      .title {
        font-weight: 560;
        color: ${palette.text};
        word-break: break-word;
      }
      .detail {
        margin-top: 3px;
        padding-left: 29px;
        font-size: 11.5px;
        line-height: 1.35;
        color: ${palette.subtext};
        word-break: break-word;
      }
      .bar-track {
        margin-top: 8px;
        margin-left: 29px;
        height: 3.5px;
        border-radius: 999px;
        background: ${palette.track};
        overflow: hidden;
      }
      .bar-fill {
        height: 100%;
        width: 0%;
        border-radius: 999px;
        background: linear-gradient(90deg, #32ADE6 0%, #007AFF 55%, #5856D6 100%);
        transition: width 160ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes xgifHudIn {
        from { opacity: 0; transform: translateY(10px) scale(0.95); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes xgifSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @media (prefers-reduced-motion: reduce) {
        .toast {
          animation: xgifFadeIn 130ms ease both;
          transition: opacity 130ms ease;
        }
        .toast.leaving {
          transform: none;
        }
        .hud-spin {
          animation: none;
        }
        .bar-fill {
          transition: none;
        }
        @keyframes xgifFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
      }
      @media (prefers-reduced-transparency: reduce) {
        .toast {
          background: ${palette.solidBg};
          backdrop-filter: none;
          -webkit-backdrop-filter: none;
        }
      }
      @media (prefers-contrast: more) {
        .toast {
          border-color: ${palette.contrastBorder};
        }
      }
    `;
  }

  function ensureToastHost() {
    let host = document.getElementById(TOAST_HOST_ID);
    const theme = detectXTheme();
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.style.cssText =
        'position:fixed;right:20px;bottom:20px;z-index:2147483647;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;';
      document.documentElement.appendChild(host);
      toastShadow = host.attachShadow({ mode: 'closed' });
      toastStyleEl = document.createElement('style');
      const defsWrap = document.createElement('div');
      defsWrap.innerHTML = HUD_SHARED_DEFS;
      toastStackEl = document.createElement('div');
      toastStackEl.className = 'stack';
      toastShadow.appendChild(toastStyleEl);
      toastShadow.appendChild(defsWrap);
      toastShadow.appendChild(toastStackEl);
    }
    if (toastStyleEl && (theme !== toastTheme || !toastStyleEl.textContent)) {
      toastTheme = theme;
      toastStyleEl.textContent = buildToastStyles(getThemePalette(theme));
    }
    return { host, stack: toastStackEl };
  }

  function finalizeRemoveToastTask(id) {
    const entry = toastTasks.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.removeTimer) clearTimeout(entry.removeTimer);
    if (entry.el && entry.el.parentNode) entry.el.remove();
    toastTasks.delete(id);

    if (toastTasks.size === 0) {
      const host = document.getElementById(TOAST_HOST_ID);
      if (host) host.remove();
      toastShadow = null;
      toastStyleEl = null;
      toastStackEl = null;
    }
  }

  function removeToastTask(id, immediate = false) {
    const entry = toastTasks.get(id);
    if (!entry) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = 0;
    }
    if (immediate) {
      finalizeRemoveToastTask(id);
      return;
    }
    if (entry.removeTimer) return;
    if (entry.el) entry.el.classList.add('leaving');
    entry.removeTimer = window.setTimeout(() => {
      finalizeRemoveToastTask(id);
    }, 170);
  }

  function showToast(id, { title, detail = '', percent = null, state = 'working', autoHideMs = 0 }) {
    const { stack } = ensureToastHost();
    let entry = toastTasks.get(id);

    if (!entry) {
      if (toastTasks.size >= MAX_TOAST_CARDS) {
        const oldestId = toastTasks.keys().next().value;
        if (oldestId !== undefined) removeToastTask(oldestId, true);
      }

      const card = document.createElement('div');
      card.className = 'toast';
      card.setAttribute('role', 'status');

      const row = document.createElement('div');
      row.className = 'row';
      const iconEl = document.createElement('span');
      iconEl.className = 'icon';
      const titleEl = document.createElement('span');
      titleEl.className = 'title';
      row.appendChild(iconEl);
      row.appendChild(titleEl);

      const detailEl = document.createElement('div');
      detailEl.className = 'detail';
      detailEl.style.display = 'none';

      const barTrack = document.createElement('div');
      barTrack.className = 'bar-track';
      barTrack.style.display = 'none';
      const barFill = document.createElement('div');
      barFill.className = 'bar-fill';
      barTrack.appendChild(barFill);

      card.appendChild(row);
      card.appendChild(detailEl);
      card.appendChild(barTrack);
      stack.appendChild(card);

      const numbered = [...toastTasks.values()].some((item) => item.lastState === 'working' && !item.timer);
      entry = { el: card, timer: 0, removeTimer: 0, lastState: '', numbered };
      toastTasks.set(id, entry);
    }

    if (entry.removeTimer) {
      clearTimeout(entry.removeTimer);
      entry.removeTimer = 0;
      entry.el.classList.remove('leaving');
    }

    const normalizedState = state === 'success' ? 'success' : state === 'error' ? 'error' : 'working';
    const iconEl = entry.el.querySelector('.icon');
    const titleEl = entry.el.querySelector('.title');
    const detailEl = entry.el.querySelector('.detail');
    const barTrack = entry.el.querySelector('.bar-track');
    const barFill = entry.el.querySelector('.bar-fill');

    if (iconEl && entry.lastState !== normalizedState) {
      iconEl.innerHTML = HUD_ICONS[normalizedState];
      entry.lastState = normalizedState;
    }
    if (titleEl) titleEl.textContent = entry.numbered ? '#' + id + ' · ' + title : title;
    if (detailEl) {
      detailEl.textContent = detail;
      detailEl.style.display = detail ? '' : 'none';
    }

    const showBar = typeof percent === 'number' && normalizedState === 'working';
    if (barTrack && barFill) {
      barTrack.style.display = showBar ? '' : 'none';
      if (showBar) {
        const clampedPct = Math.max(0, Math.min(100, Math.round(percent)));
        barFill.style.width = `${clampedPct}%`;
      }
    }

    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = 0;
    }
    if (autoHideMs > 0) {
      entry.timer = window.setTimeout(() => {
        removeToastTask(id, false);
      }, autoHideMs);
    }
  }

  // ---- Serial Transcode & Download Queue (maxConcurrency = 1) ----
  function handleAction(hit, mode) {
    const taskId = ++toastSeq;
    if (isActionRunning) {
      showToast(taskId, {
        title: tr('toastQueued'),
        state: 'working',
      });
    }
    // Start identity resolution on click, before closing X's menu. Never queue a DOM node.
    const media = resolveMp4Url(hit, mode).catch(() => null);
    actionQueue.push({ taskId, media, mode });
    drainActionQueue();
  }

  async function drainActionQueue() {
    if (isActionRunning) return;
    isActionRunning = true;
    try {
      while (actionQueue.length > 0) {
        const job = actionQueue.shift();
        try {
          await runActionTask(job.taskId, job.media, job.mode);
        } catch (_) {
          // Handled inside runActionTask; continue draining remaining queued tasks
        }
      }
    } finally {
      isActionRunning = false;
    }
  }

  async function saveDownload(taskId, file, title, detail = '') {
    showToast(taskId, { title: tr('toastDownloading'), percent: 96 });
    const res = await sendRuntimeMessage({ type: 'DOWNLOAD_FILE', ...file }, 'errDownloadFailed');
    if (!res?.ok) {
      throw new Error(res?.error || tr(res?.canceled ? 'errDownloadCanceled' : 'errDownloadFailed'));
    }
    if (!res.completed) {
      showToast(taskId, { title: tr('toastPending'), autoHideMs: 4800 });
      return;
    }
    showToast(taskId, { title, detail, state: 'success', autoHideMs: 3800 });
  }

  async function runActionTask(taskId, media, mode) {
    const modeLabel =
      mode === 'sticker' ? tr('menuSticker') : mode === 'hd' ? tr('menuHd') : tr('menuMp4');

    showToast(taskId, {
      title: tr('toastResolving'),
      percent: 6,
      state: 'working',
    });

    try {
      const resolved = await media;
      if (!resolved?.url || (!settings.enableOnVideos && !resolved.isGif)) {
        throw new Error(tr('errNoMediaUrl'));
      }

      const filename = buildFilename(resolved, mode);

      if (mode === 'mp4') {
        await saveDownload(taskId, { url: resolved.url, filename }, tr('toastSavedMp4'));
        return;
      }

      // Sticker / HD GIF pipeline
      showToast(taskId, {
        title: tr('toastFetching'),
        percent: 14,
        state: 'working',
      });

      const fetchRes = await sendRuntimeMessage(
        {
          type: 'FETCH_MEDIA',
          url: resolved.url,
        },
        'errFetchFailed'
      );
      if (!fetchRes || !fetchRes.ok || !fetchRes.base64) {
        throw new Error((fetchRes && fetchRes.error) || tr('errFetchFailed'));
      }

      const mp4Bytes = base64ToUint8Array(fetchRes.base64);

      if (!window.__XGifEncoder || typeof window.__XGifEncoder.convertMp4ToGif !== 'function') {
        throw new Error(tr('errNoEncoder'));
      }

      const result = await window.__XGifEncoder.convertMp4ToGif(mp4Bytes, mode, (info) => {
        const rawPct = info && typeof info.percent === 'number' ? Math.max(0, Math.min(100, Math.round(info.percent))) : 0;
        const mappedPct = 16 + Math.round(rawPct * 0.78);
        showToast(taskId, {
          title: tr('toastConverting', { mode: modeLabel, percent: rawPct }),
          percent: mappedPct,
          state: 'working',
        });
      });

      if (!result || !result.dataUrl) {
        throw new Error(tr('errDownloadFailed'));
      }

      // Double-check strict preset size limit before sending to background download
      const targetMaxBytes =
        (window.__XGifEncoder.PRESETS &&
          window.__XGifEncoder.PRESETS[mode] &&
          window.__XGifEncoder.PRESETS[mode].maxBytes) ||
        PRESET_MAX_BYTES[mode];
      const actualBytes =
        typeof result.sizeBytes === 'number'
          ? result.sizeBytes
          : (result.bytes ? result.bytes.byteLength : 0);
      if (targetMaxBytes && actualBytes > targetMaxBytes) {
        const limitErr = new Error(tr('errExceedLimit'));
        limitErr.code = 'EXCEED_SIZE_LIMIT';
        throw limitErr;
      }

      const size = formatBytes(actualBytes);
      const title = tr(result.truncated ? 'toastSavedTruncated' : 'toastSaved', { size });
      await saveDownload(taskId, { dataUrl: result.dataUrl, filename, mode }, title,
        result.width + ' × ' + result.height);
    } catch (err) {
      const errDetail =
        err && err.code === 'EXCEED_SIZE_LIMIT'
          ? tr('errExceedLimit')
          : (err && err.message ? err.message : String(err));
      showToast(taskId, {
        title: tr('toastErrorPrefix').replace(/[:：]\s*$/, ''),
        detail: errDetail,
        state: 'error',
        autoHideMs: 4800,
      });
    }
  }

  // ---- Companion / Fallback Context Menu (Scheme B1 + B2) ----
  function closeMenu() {
    if (activeMenuCleanup) {
      const fn = activeMenuCleanup;
      activeMenuCleanup = null;
      fn();
    }
    const existing = document.getElementById(MENU_HOST_ID);
    if (existing) existing.remove();
  }

  function dismissXMenuSafely(xMenuEl) {
    if (!xMenuEl || !xMenuEl.isConnected) return;
    // Try clicking X's own transparent menu backdrop inside #layers without pressing Escape (so Lightbox stays open)
    const layers = document.getElementById('layers');
    if (!layers || !layers.contains(xMenuEl)) return;
    let portalRoot = xMenuEl;
    while (portalRoot.parentElement && portalRoot.parentElement !== layers) {
      portalRoot = portalRoot.parentElement;
    }
    const masks = portalRoot.querySelectorAll('[data-testid="mask"]');
    if (masks.length !== 1 || portalRoot.querySelector('[aria-modal="true"], [role="dialog"]')) return;
    const clickTarget = masks[0];
    if (clickTarget && typeof clickTarget.click === 'function') {
      try {
        clickTarget.click();
      } catch (_) {}
    }
  }

  function findXMenus() {
    const layers = document.getElementById('layers');
    const inLayers = layers
      ? Array.from(layers.querySelectorAll('[role="menu"], [data-testid="Dropdown"]'))
      : [];
    if (inLayers.length > 0) return inLayers;
    return Array.from(document.querySelectorAll('[role="menu"], [data-testid="Dropdown"]')).filter(
      (el) => el.id !== MENU_HOST_ID && !el.closest(`#${MENU_HOST_ID}`)
    );
  }

  function visibleMenuRect(el) {
    if (!el.isConnected || el.closest('[hidden], [aria-hidden="true"]')) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 20 || rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= innerWidth || rect.top >= innerHeight) return null;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.opacity !== '0' ? rect : null;
  }

  function pickVisibleXMenu(candidates, preExisting, clientX, clientY) {
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const rect = visibleMenuRect(el);
      if (!rect) continue;
      const before = preExisting.get(el);
      if (before && before.left === rect.left && before.top === rect.top) continue;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dist = Math.hypot(cx - clientX, cy - clientY);
      if (dist < 420 && dist < bestDist) {
        bestDist = dist;
        best = el;
      }
    }
    return best;
  }

  function mountCompanionMenu(hit, xMenuEl, preExisting) {
    closeMenu();

    const host = document.createElement('div');
    host.id = MENU_HOST_ID;
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;';
    document.documentElement.appendChild(host);
    const panel = window.__XGifMenu.mount(host, tr);

    // Position the panel: anchored below X's native dropdown (B1), or at cursor (B2)
    const positionPanel = () => {
      if (!host.isConnected) return;
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // Ignore the entry animation's temporary scale.
      const pw = panel.offsetWidth;
      const ph = panel.offsetHeight;

      let left;
      let top;
      let flippedUp = false;

      if (xMenuEl && xMenuEl.isConnected) {
        const xRect = xMenuEl.getBoundingClientRect();
        if (xRect.width > 40 && xRect.height > 16) {
          panel.style.minWidth = `${Math.min(vw - 16, Math.max(204, Math.min(292, Math.round(xRect.width))))}px`;
          const finalW = panel.offsetWidth;
          const finalH = panel.offsetHeight;

          left = xRect.left;
          if (xRect.bottom + 6 + finalH <= vh - margin) {
            top = xRect.bottom + 6;
            flippedUp = false;
          } else if (xRect.top - 6 - finalH >= margin) {
            top = xRect.top - 6 - finalH;
            flippedUp = true;
          } else {
            top = Math.max(margin, vh - finalH - margin);
          }

          left = Math.max(margin, Math.min(left, vw - finalW - margin));
          panel.style.transformOrigin = flippedUp ? 'bottom center' : 'top center';
          host.style.left = `${Math.round(left)}px`;
          host.style.top = `${Math.round(top)}px`;
          return;
        }
      }

      // B2 fallback: at cursor with spatial transform-origin anchored to click point
      let flipLeft = false;
      left = hit.clientX + 2;
      top = hit.clientY + 2;
      if (left + pw > vw - margin) {
        left = Math.max(margin, hit.clientX - pw - 2);
        flipLeft = true;
      }
      if (top + ph > vh - margin) {
        top = Math.max(margin, hit.clientY - ph - 2);
        flippedUp = true;
      }

      panel.style.transformOrigin = `${flippedUp ? 'bottom' : 'top'} ${flipLeft ? 'right' : 'left'}`;
      host.style.left = `${Math.round(left)}px`;
      host.style.top = `${Math.round(top)}px`;
    };

    positionPanel();
    let posRafId = window.requestAnimationFrame(() => {
      posRafId = 0;
      positionPanel();
    });

    // Stop click propagation so underlying X video doesn't pause/navigate
    const stopProp = (ev) => ev.stopPropagation();
    panel.addEventListener('pointerdown', stopProp);
    panel.addEventListener('mousedown', stopProp);
    panel.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    panel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const btn = ev.target && ev.target.closest ? ev.target.closest('button[data-mode]') : null;
      if (!btn) return;
      const mode = btn.getAttribute('data-mode');
      if (mode) handleAction(hit, mode);
      closeMenu();
      dismissXMenuSafely(xMenuEl);
    });

    // Auto-dismiss listeners
    const mountedSeq = menuOpenSeq;
    const onOutsidePointerDown = (ev) => {
      const path = ev.composedPath ? ev.composedPath() : [];
      if (ev.target === host || path.includes(host)) return;
      // Allow clicking X's own menu item ("Copy GIF address") without blocking it; close right after if still same menu
      if (xMenuEl && (ev.target === xMenuEl || path.includes(xMenuEl))) {
        window.setTimeout(() => {
          if (mountedSeq === menuOpenSeq) closeMenu();
        }, 0);
        return;
      }
      closeMenu();
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') closeMenu();
    };

    const onScrollOrResize = () => closeMenu();

    let lateTimer = 0;
    const layers = document.getElementById('layers') || document.body;
    const menuResize = new ResizeObserver(positionPanel);
    const menuObserver = new MutationObserver(() => {
      if (mountedSeq !== menuOpenSeq || !host.isConnected) return;
      if (!xMenuEl) {
        const lateMenu = pickVisibleXMenu(findXMenus(), preExisting, hit.clientX, hit.clientY);
        if (!lateMenu) return;
        if (!isHitStillMounted(hit)) return closeMenu();
        xMenuEl = lateMenu;
        clearTimeout(lateTimer);
        observeAnchor();
      }
      if (!visibleMenuRect(xMenuEl)) return closeMenu();
      positionPanel();
    });

    function observeAnchor() {
      menuObserver.disconnect();
      menuObserver.observe(layers, { childList: true, subtree: true });
      for (let el = xMenuEl; el && el !== layers; el = el.parentElement) {
        menuObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'] });
      }
      menuResize.observe(xMenuEl);
    }
    if (xMenuEl) {
      observeAnchor();
    } else {
      // Keep the same clickable panel while waiting briefly for a slow or reused X menu.
      menuObserver.observe(layers, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
      });
      lateTimer = window.setTimeout(() => menuObserver.disconnect(), LATE_MENU_WAIT_MS);
    }

    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('blur', onScrollOrResize);

    activeMenuCleanup = () => {
      if (posRafId) {
        window.cancelAnimationFrame(posRafId);
        posRafId = 0;
      }
      window.removeEventListener('pointerdown', onOutsidePointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('blur', onScrollOrResize);
      clearTimeout(lateTimer);
      menuResize.disconnect();
      menuObserver.disconnect();
    };
  }

  let pendingB1Observer = null;
  let pendingB1Timer = 0;
  let pendingB1Raf = 0;
  let pendingB1CancelCleanup = null;

  function cancelPendingB1Wait(invalidateSeq = true) {
    if (invalidateSeq) menuOpenSeq++;
    if (pendingB1Observer) {
      pendingB1Observer.disconnect();
      pendingB1Observer = null;
    }
    if (pendingB1Timer) {
      clearTimeout(pendingB1Timer);
      pendingB1Timer = 0;
    }
    if (pendingB1Raf) {
      window.cancelAnimationFrame(pendingB1Raf);
      pendingB1Raf = 0;
    }
    if (pendingB1CancelCleanup) {
      const fn = pendingB1CancelCleanup;
      pendingB1CancelCleanup = null;
      fn();
    }
  }

  function isHitStillMounted(hit) {
    if (!hit?.video?.isConnected || !hit.playerContainer?.contains(hit.video)) return false;
    const poster = getVideoPoster(hit.video, hit.playerContainer);
    if (poster !== hit.poster) return false;
    if (!poster && getDirectVideoSrc(hit.video) !== hit.directSrc) return false;
    const meta = extractTweetMeta(hit.video, hit.playerContainer);
    return meta.tweetId === hit.tweetMeta.tweetId &&
      meta.mediaIndex === hit.tweetMeta.mediaIndex && meta.isQuoted === hit.tweetMeta.isQuoted;
  }

  function openMenuWithB1AndB2Fallback(hit) {
    cancelPendingB1Wait(true);
    closeMenu();

    const mySeq = ++menuOpenSeq;
    const preExisting = new WeakMap(findXMenus().map((el) => [el, visibleMenuRect(el)]));
    let settled = false;

    const cancelWaitOnUserAction = (ev) => {
      if (ev && ev.type === 'keydown' && ev.key !== 'Escape') return;
      if (mySeq !== menuOpenSeq) return;
      settled = true;
      cancelPendingB1Wait(true);
      closeMenu();
    };

    window.addEventListener('keydown', cancelWaitOnUserAction, true);
    window.addEventListener('scroll', cancelWaitOnUserAction, true);
    window.addEventListener('blur', cancelWaitOnUserAction);
    window.addEventListener('resize', cancelWaitOnUserAction);
    window.addEventListener('pointerdown', cancelWaitOnUserAction, true);

    pendingB1CancelCleanup = () => {
      window.removeEventListener('keydown', cancelWaitOnUserAction, true);
      window.removeEventListener('scroll', cancelWaitOnUserAction, true);
      window.removeEventListener('blur', cancelWaitOnUserAction);
      window.removeEventListener('resize', cancelWaitOnUserAction);
      window.removeEventListener('pointerdown', cancelWaitOnUserAction, true);
    };

    const tryAttachB1 = () => {
      if (settled || mySeq !== menuOpenSeq) return true;
      if (!isHitStillMounted(hit)) {
        settled = true;
        cancelPendingB1Wait(true);
        return true;
      }
      const xMenu = pickVisibleXMenu(findXMenus(), preExisting, hit.clientX, hit.clientY);
      if (xMenu) {
        settled = true;
        cancelPendingB1Wait(false);
        mountCompanionMenu(hit, xMenu);
        return true;
      }
      return false;
    };

    const layers = document.getElementById('layers') || document.body;
    pendingB1Observer = new MutationObserver(() => {
      tryAttachB1();
    });
    pendingB1Observer.observe(layers, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
    });

    // Check on next frame in case X mounted synchronously within the same event turn
    pendingB1Raf = window.requestAnimationFrame(() => {
      pendingB1Raf = 0;
      if (mySeq !== menuOpenSeq) return;
      tryAttachB1();
    });

    // B2 fallback if X's dropdown doesn't appear within 120ms
    pendingB1Timer = window.setTimeout(() => {
      pendingB1Timer = 0;
      if (settled || mySeq !== menuOpenSeq) return;
      if (!isHitStillMounted(hit)) {
        settled = true;
        cancelPendingB1Wait(true);
        return;
      }
      if (tryAttachB1()) return;
      settled = true;
      cancelPendingB1Wait(false);
      mountCompanionMenu(hit, null, preExisting);
    }, B1_WAIT_MS);
  }

  // ---- Global Capture Listeners ----
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 2 || e.shiftKey) return;
      const hit = detectMediaTargetAtPoint(e.clientX, e.clientY);
      lastPointerHit = hit
        ? { hit, ts: Date.now(), x: e.clientX, y: e.clientY }
        : null;
    },
    { capture: true }
  );

  window.addEventListener(
    'contextmenu',
    (e) => {
      // Hold Shift to bypass extension completely
      if (e.shiftKey) {
        cancelPendingB1Wait();
        closeMenu();
        return;
      }

      // Ignore right-clicks on our own menu
      const menuHost = document.getElementById(MENU_HOST_ID);
      if (menuHost && e.composedPath && e.composedPath().includes(menuHost)) {
        return;
      }

      let hit = detectMediaTargetAtPoint(e.clientX, e.clientY);
      if (
        !hit &&
        lastPointerHit &&
        Date.now() - lastPointerHit.ts <= POINTER_HIT_TTL_MS &&
        Math.hypot(e.clientX - lastPointerHit.x, e.clientY - lastPointerHit.y) <= 24
      ) {
        hit = {
          ...lastPointerHit.hit,
          clientX: e.clientX,
          clientY: e.clientY,
        };
      }
      lastPointerHit = null;

      if (!hit) {
        cancelPendingB1Wait();
        closeMenu();
        return;
      }

      if (!settings.enableOnVideos && !hit.isLikelyGif) {
        cancelPendingB1Wait();
        closeMenu();
        return;
      }

      // Do NOT preventDefault/stopPropagation: let X render its native "Copy GIF address" menu,
      // then attach our Shadow DOM companion menu directly underneath (B1), with 120ms B2 fallback.
      openMenuWithB1AndB2Fallback(hit);
    },
    { capture: true }
  );
})();
