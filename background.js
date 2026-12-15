'use strict';

try {
  if (typeof importScripts === 'function') {
    importScripts('lib/i18n.js', 'lib/save-folder.js');
  }
} catch (_) {
  // 允许在无 importScripts 的单测沙箱中运行，自动走安全兜底文案
}

const VALID_LANGUAGES = new Set([
  'auto',
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'es',
]);

const DEFAULT_SETTINGS = Object.freeze({
  subFolder: '',
  enableOnVideos: false,
  language: 'auto',
});

const ALLOWED_MEDIA_HOSTS = new Set([
  'video.twimg.com',
]);

const ALLOWED_WEB_HOSTS = new Set([
  'x.com',
  'twitter.com',
]);

const RESERVED_WIN_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FETCH_TIMEOUT_MS = 45000;
const MAX_FETCH_MEDIA_BYTES = 45 * 1024 * 1024;
const GIF_LIMITS = { sticker: 950 * 1024, hd: 4.5 * 1024 * 1024 };
// 24576 是 3 的整数倍，分块 btoa 拼接无中间 '=' 填充且避免爆调用栈
const BASE64_CHUNK_BYTES = 24576;

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
const SESSION_BLOBS_KEY = '__xgif_blob_downloads_v1';
const BLOB_REVOKE_FALLBACK_MS = 5 * 60 * 1000;
const OFFSCREEN_IDLE_CLOSE_MS = 15 * 1000;
const DOWNLOAD_WAIT_TIMEOUT_MS = 20 * 1000;
const DIRECT_DATA_URL_SAFE_LIMIT = 1_800_000;
const GIF_DATAURL_PREFIX = 'data:image/gif;base64,';

let offscreenMutex = Promise.resolve();
let sessionMutex = Promise.resolve();
let idleCloseTimer = null;
let inFlightBlobCreations = 0;

const pendingBlobDownloads = new Map();
const downloadWaiters = new Map();
const recentlyEndedDownloads = new Map();

function bgT(key, params, fallback, langPref) {
  try {
    const i18n = globalThis.__XGifI18n;
    if (i18n && typeof i18n.t === 'function') {
      const translated = i18n.t(key, params || null, langPref || 'auto');
      if (translated && translated !== key) {
        return translated;
      }
    }
  } catch (_) {}
  return fallback;
}

function isSameExtensionSender(sender) {
  if (!chrome.runtime || !chrome.runtime.id) return true;
  return Boolean(sender && sender.id === chrome.runtime.id);
}

function isExtensionPageSender(sender) {
  if (!isSameExtensionSender(sender)) return false;
  if (typeof sender?.url !== 'string') return false;
  const extOrigin = chrome.runtime?.getURL ? chrome.runtime.getURL('') : 'chrome-extension://';
  return sender.url.startsWith(extOrigin);
}

function isAllowedWebOrExtensionSender(sender) {
  if (!isSameExtensionSender(sender)) return false;
  if (isExtensionPageSender(sender)) return true;

  const candidateUrl = sender?.url || sender?.tab?.url || '';
  if (!candidateUrl) return false;
  try {
    const parsed = new URL(candidateUrl);
    return parsed.protocol === 'https:' && ALLOWED_WEB_HOSTS.has(parsed.hostname);
  } catch (_) {
    return false;
  }
}

function sanitizeLanguage(raw) {
  if (typeof raw === 'string' && VALID_LANGUAGES.has(raw)) {
    return raw;
  }
  return 'auto';
}

function sanitizePathComponent(raw, fallback = 'x_gif') {
  let s = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');

  if (!s || s === '.' || s === '..') {
    return fallback;
  }
  if (RESERVED_WIN_NAMES.test(s)) {
    s = `_${s}`;
  }
  return s;
}

// Leave room for the extension and Chrome's uniquifying suffix. Keep whole code points.
function truncateComponent(value, maxUnits, maxBytes) {
  let out = '';
  const encoder = new TextEncoder();
  for (const char of value) {
    maxBytes -= encoder.encode(char).length;
    if (maxBytes < 0 || out.length + char.length > maxUnits) break;
    out += char;
  }
  return out.replace(/[. ]+$/, '');
}

function sanitizeFilename(raw, fallback = 'x_gif.gif') {
  const base = String(raw ?? '').split(/[\\/]/).pop() || '';
  const ext = fallback.slice(fallback.lastIndexOf('.'));
  if (!base.toLowerCase().endsWith(ext)) return fallback;
  const stem = sanitizePathComponent(base.slice(0, -ext.length));
  return sanitizePathComponent(truncateComponent(stem, 160 - ext.length, 235)) + ext;
}

function sanitizeSubFolder(raw) {
  const parts = [];
  let remaining = 120;
  for (const segment of String(raw ?? '').split(/[\\/]+/)) {
    const clean = sanitizePathComponent(segment, '');
    if (!clean) continue;
    const name = sanitizePathComponent(truncateComponent(clean, remaining, 240), '');
    if (!name || name.length > remaining) break;
    parts.push(name);
    remaining -= name.length + 1;
    if (parts.length === 4 || remaining <= 0) break;
  }
  return parts.join('/');
}

function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    subFolder: sanitizeSubFolder(
      input.subFolder !== undefined ? input.subFolder : DEFAULT_SETTINGS.subFolder
    ),
    enableOnVideos:
      typeof input.enableOnVideos === 'boolean'
        ? input.enableOnVideos
        : DEFAULT_SETTINGS.enableOnVideos,
    language: sanitizeLanguage(
      input.language !== undefined ? input.language : DEFAULT_SETTINGS.language
    ),
  };
}

// A failed sync write must remain visible after the popup closes or the worker sleeps.
let settingsWrites = Promise.resolve();

async function readSettings() {
  const local = await chrome.storage.local
    .get(['subFolder', 'enableOnVideos', 'language', 'pendingSettings'])
    .catch(() => ({}));
  const pending = local.pendingSettings || {};
  let stored;
  try {
    stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  } catch (_) {
    stored = local;
  }
  return { settings: normalizeSettings({ ...stored, ...pending }), pending };
}

async function getSettings() {
  await settingsWrites;
  return (await readSettings()).settings;
}

function saveSettings(partial) {
  const write = settingsWrites.then(() => writeSettings(partial));
  settingsWrites = write.catch(() => {});
  return write;
}

async function writeSettings(partial) {
  const { settings: current, pending } = await readSettings();
  const input = partial && typeof partial === 'object' ? partial : {};
  const updates = {};

  if (Object.prototype.hasOwnProperty.call(input, 'subFolder') && input.subFolder !== undefined) {
    updates.subFolder = sanitizeSubFolder(input.subFolder);
  }
  if (
    Object.prototype.hasOwnProperty.call(input, 'enableOnVideos') &&
    typeof input.enableOnVideos === 'boolean'
  ) {
    updates.enableOnVideos = input.enableOnVideos;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'language') && input.language !== undefined) {
    updates.language = sanitizeLanguage(input.language);
  }

  const next = { ...pending, ...updates };
  if (!Object.keys(next).length) return current;
  try {
    await chrome.storage.sync.set(next);
  } catch (_) {
    await chrome.storage.local.set({ pendingSettings: next });
    return { ...current, ...updates };
  }
  if (Object.keys(pending).length) await chrome.storage.local.remove('pendingSettings');
  return { ...current, ...updates };
}

function parseAllowedMediaUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? ''));
  } catch (_) {
    throw new Error('无效的媒体链接');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_MEDIA_HOSTS.has(parsed.hostname) ||
      parsed.port || parsed.username || parsed.password) {
    throw new Error(`不允许访问的媒体域名：${parsed.hostname || 'unknown'}`);
  }
  if (!/\.mp4$/i.test(parsed.pathname) || /\/(?:pl|seg|segments)\/|\/init\.mp4$/i.test(parsed.pathname)) {
    throw new Error('需要完整的 MP4 视频链接');
  }
  return parsed.href;
}

function validateGifDataUrl(dataUrl, mode) {
  if (mode !== 'sticker' && mode !== 'hd') return { ok: false, reason: '未知的 GIF 档位' };
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(GIF_DATAURL_PREFIX)) {
    return { ok: false, reason: '只允许标准 GIF base64 数据' };
  }
  const b64 = dataUrl.slice(GIF_DATAURL_PREFIX.length);
  if (b64.length < 16) {
    return { ok: false, reason: 'GIF 数据不完整' };
  }
  if (!b64.startsWith('R0lGODlh')) {
    return { ok: false, reason: 'GIF 文件头魔数校验失败' };
  }
  if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { ok: false, reason: 'GIF base64 编码非法' };
  }
  if (!atob(b64.slice(-4)).endsWith(';')) {
    return { ok: false, reason: '缺少 GIF 结束标记' };
  }
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((b64.length * 3) / 4) - padding;
  if (decodedBytes <= 0 || decodedBytes > GIF_LIMITS[mode]) {
    return { ok: false, reason: 'GIF 体积超出允许范围' };
  }
  return { ok: true, decodedBytes };
}

function uint8ArrayToBase64(bytes) {
  const total = bytes.byteLength;
  if (total === 0) return '';

  const chunks = [];
  for (let offset = 0; offset < total; offset += BASE64_CHUNK_BYTES) {
    const end = Math.min(offset + BASE64_CHUNK_BYTES, total);
    let binary = '';
    for (let i = offset; i < end; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    chunks.push(btoa(binary));
  }
  return chunks.join('');
}

function formatOversizeError(byteLength, langPref) {
  const sizeMb = (byteLength / (1024 * 1024)).toFixed(1);
  const fallback = `视频体积过大（${sizeMb} MB，超过 45 MB 限制），无法在浏览器内转码，建议改用「原画 MP4」直接下载`;
  return bgT('errFileTooLarge', { size: `${sizeMb} MB`, mb: sizeMb }, fallback, langPref);
}

// ---------- storage.session 持久化（抗 SW 休眠重启） ----------

function withSessionLock(fn) {
  const next = sessionMutex.then(fn, fn);
  sessionMutex = next.catch(() => {});
  return next;
}

async function readSessionBlobMap() {
  if (!chrome.storage || !chrome.storage.session) return {};
  try {
    const data = await chrome.storage.session.get(SESSION_BLOBS_KEY);
    const map = data && data[SESSION_BLOBS_KEY];
    return map && typeof map === 'object' ? { ...map } : {};
  } catch (_) {
    return {};
  }
}

async function writeSessionBlobMap(map) {
  if (!chrome.storage || !chrome.storage.session) return;
  try {
    await chrome.storage.session.set({ [SESSION_BLOBS_KEY]: map });
  } catch (_) {}
}

function persistSessionBlob(downloadId, blobUrl) {
  return withSessionLock(async () => {
    const map = await readSessionBlobMap();
    map[String(downloadId)] = blobUrl;
    await writeSessionBlobMap(map);
  });
}

function popSessionBlob(downloadId) {
  return withSessionLock(async () => {
    const map = await readSessionBlobMap();
    const key = String(downloadId);
    const blobUrl = typeof map[key] === 'string' ? map[key] : '';
    if (blobUrl) {
      delete map[key];
      await writeSessionBlobMap(map);
    }
    return { blobUrl, remainingCount: Object.keys(map).length };
  });
}

async function getSessionBlobCount() {
  const map = await readSessionBlobMap();
  return Object.keys(map).length;
}

// ---------- Offscreen 互斥锁与空闲回收 ----------

function withOffscreenLock(fn) {
  const next = offscreenMutex.then(fn, fn);
  offscreenMutex = next.catch(() => {});
  return next;
}

function cancelScheduledOffscreenClose() {
  if (idleCloseTimer !== null) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
}

async function hasOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    return contexts.length > 0;
  }
  if (typeof self !== 'undefined' && self.clients && typeof self.clients.matchAll === 'function') {
    const matched = await self.clients.matchAll();
    return matched.some((client) => client.url === offscreenUrl);
  }
  return false;
}

async function ensureOffscreenDocumentLocked() {
  cancelScheduledOffscreenClose();
  if (await hasOffscreenDocument()) {
    return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ['BLOBS'],
      justification: '将超过 2MB 的 GIF dataUrl 转为同源 blob URL 以支持高清动图下载',
    });
  } catch (err) {
    if (!(await hasOffscreenDocument())) {
      throw err;
    }
  }
}

async function createBlobUrlInOffscreen(dataUrl) {
  inFlightBlobCreations++;
  cancelScheduledOffscreenClose();
  try {
    return await withOffscreenLock(async () => {
      await ensureOffscreenDocumentLocked();
      const res = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'CREATE_BLOB_URL',
        dataUrl,
      });
      if (!res || !res.ok || typeof res.blobUrl !== 'string') {
        throw new Error(res?.error || 'Offscreen 生成 Blob URL 失败');
      }
      return res.blobUrl;
    });
  } finally {
    inFlightBlobCreations = Math.max(0, inFlightBlobCreations - 1);
  }
}

function scheduleOffscreenIdleClose() {
  cancelScheduledOffscreenClose();
  if (pendingBlobDownloads.size > 0 || inFlightBlobCreations > 0) {
    return;
  }
  idleCloseTimer = setTimeout(() => {
    idleCloseTimer = null;
    closeOffscreenDocumentIfIdle().catch(() => {});
  }, OFFSCREEN_IDLE_CLOSE_MS);
}

async function closeOffscreenDocumentIfIdle() {
  return withOffscreenLock(async () => {
    if (pendingBlobDownloads.size > 0 || inFlightBlobCreations > 0) {
      return;
    }
    if ((await getSessionBlobCount()) > 0) {
      return;
    }
    if (!(await hasOffscreenDocument())) {
      return;
    }
    try {
      const status = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'GET_ACTIVE_COUNT',
      });
      if (status && status.ok && status.activeCount > 0) {
        return;
      }
    } catch (_) {}

    if (chrome.offscreen && typeof chrome.offscreen.closeDocument === 'function') {
      try {
        await chrome.offscreen.closeDocument();
      } catch (_) {}
    }
  });
}

async function revokeBlobUrlInOffscreen(blobUrl) {
  if (!blobUrl) return;
  let activeCount = 0;
  try {
    await withOffscreenLock(async () => {
      if (!(await hasOffscreenDocument())) return;
      const res = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'REVOKE_BLOB_URL',
        blobUrl,
      });
      if (res && typeof res.activeCount === 'number') {
        activeCount = res.activeCount;
      }
    });
  } catch (_) {}

  if (activeCount === 0 && pendingBlobDownloads.size === 0 && inFlightBlobCreations === 0) {
    scheduleOffscreenIdleClose();
  }
}

async function cleanupBlobForDownload(downloadId) {
  let blobUrl = '';
  const memEntry = pendingBlobDownloads.get(downloadId);
  if (memEntry) {
    clearTimeout(memEntry.timerId);
    pendingBlobDownloads.delete(downloadId);
    blobUrl = memEntry.blobUrl;
  }

  const sessionRes = await popSessionBlob(downloadId);
  if (!blobUrl && sessionRes.blobUrl) {
    blobUrl = sessionRes.blobUrl;
  }

  if (blobUrl) {
    await revokeBlobUrlInOffscreen(blobUrl);
  } else if (
    sessionRes.remainingCount === 0 &&
    pendingBlobDownloads.size === 0 &&
    inFlightBlobCreations === 0
  ) {
    scheduleOffscreenIdleClose();
  }
}

async function trackBlobDownload(downloadId, blobUrl) {
  cancelScheduledOffscreenClose();
  await persistSessionBlob(downloadId, blobUrl);

  if (recentlyEndedDownloads.has(downloadId)) {
    await cleanupBlobForDownload(downloadId);
    return;
  }

  const timerId = setTimeout(() => {
    cleanupBlobForDownload(downloadId).catch(() => {});
  }, BLOB_REVOKE_FALLBACK_MS);

  pendingBlobDownloads.set(downloadId, { blobUrl, timerId });
}

// ---------- 下载终态等待 ----------

function resolveDownloadWaiter(downloadId, state) {
  const waiter = downloadWaiters.get(downloadId);
  if (waiter) {
    clearTimeout(waiter.timerId);
    downloadWaiters.delete(downloadId);
    waiter.resolve(state);
    return true;
  }
  return false;
}

function waitForDownloadEnd(downloadId) {
  const recent = recentlyEndedDownloads.get(downloadId);
  if (recent) {
    recentlyEndedDownloads.delete(downloadId);
    return Promise.resolve(recent);
  }

  return new Promise((resolve) => {
    const finish = (state) => {
      if (downloadWaiters.has(downloadId)) {
        const entry = downloadWaiters.get(downloadId);
        clearTimeout(entry.timerId);
        downloadWaiters.delete(downloadId);
        resolve(state);
      }
    };

    const timerId = setTimeout(async () => {
      let state = 'timeout';
      if (chrome.downloads && typeof chrome.downloads.search === 'function') {
        try {
          const items = await chrome.downloads.search({ id: downloadId });
          if (items && items[0] && (items[0].state === 'complete' || items[0].state === 'interrupted')) {
            state = items[0].state;
          }
        } catch (_) {}
      }
      finish(state);
    }, DOWNLOAD_WAIT_TIMEOUT_MS);

    downloadWaiters.set(downloadId, { resolve, timerId });

    // 防止 download() 返回前就已经进入终态而错过 onChanged
    if (chrome.downloads && typeof chrome.downloads.search === 'function') {
      chrome.downloads
        .search({ id: downloadId })
        .then((items) => {
          if (items && items[0] && (items[0].state === 'complete' || items[0].state === 'interrupted')) {
            finish(items[0].state);
          }
        })
        .catch(() => {});
    }
  });
}

if (chrome.downloads && chrome.downloads.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    if (!delta || !delta.state) return;
    const state = delta.state.current;
    if (state !== 'complete' && state !== 'interrupted') return;

    const hadWaiter = resolveDownloadWaiter(delta.id, state);
    if (!hadWaiter) {
      recentlyEndedDownloads.set(delta.id, state);
      setTimeout(() => recentlyEndedDownloads.delete(delta.id), 15000);
    }

    cleanupBlobForDownload(delta.id).catch(() => {});
  });
}

// ---------- 核心消息处理 ----------

async function readStreamWithLimit(response, controller, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = await response.arrayBuffer();
    if (!buf || buf.byteLength === 0) {
      return { empty: true };
    }
    if (buf.byteLength > maxBytes) {
      return { oversize: true, totalBytes: buf.byteLength };
    }
    return { bytes: new Uint8Array(buf), totalBytes: buf.byteLength };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch (_) {}
        controller.abort();
        return { oversize: true, totalBytes };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch (_) {}
  }

  if (totalBytes === 0) {
    return { empty: true };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes: merged, totalBytes };
}

async function handleFetchMedia(url) {
  const settings = await getSettings();
  const langPref = settings.language;
  const safeUrl = parseAllowedMediaUrl(url);
  const controller = new AbortController();
  let abortedForOversize = false;
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(safeUrl, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) {
      const msg = bgT(
        'errFetchFailed',
        { status: String(response.status) },
        `下载媒体失败（HTTP ${response.status}）`,
        langPref
      );
      throw new Error(msg);
    }

    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (contentType && !['video/mp4', 'application/mp4', 'application/octet-stream'].includes(contentType)) {
      controller.abort();
      throw new Error(bgT('errFetchFailed', null, '媒体格式不正确', langPref));
    }
    const contentLengthHeader = response.headers.get('content-length');
    const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
    if (Number.isFinite(declaredLength) && declaredLength > MAX_FETCH_MEDIA_BYTES) {
      abortedForOversize = true;
      try {
        await response.body?.cancel?.();
      } catch (_) {}
      controller.abort();
      return { ok: false, error: formatOversizeError(declaredLength, langPref) };
    }

    const streamResult = await readStreamWithLimit(response, controller, MAX_FETCH_MEDIA_BYTES);
    if (streamResult.oversize) {
      abortedForOversize = true;
      return { ok: false, error: formatOversizeError(streamResult.totalBytes, langPref) };
    }
    if (streamResult.empty || !streamResult.bytes) {
      throw new Error(bgT('errFetchFailed', null, '下载到的媒体文件为空', langPref));
    }

    const base64 = uint8ArrayToBase64(streamResult.bytes);
    return {
      ok: true,
      base64,
      contentType,
      sizeBytes: streamResult.totalBytes,
    };
  } catch (err) {
    if (err && err.name === 'AbortError' && !abortedForOversize) {
      return {
        ok: false,
        error: bgT('errFetchFailed', null, '下载媒体超时，请检查网络连接或代理', langPref),
      };
    }
    return {
      ok: false,
      error: err?.message || bgT('errFetchFailed', null, '下载媒体失败', langPref),
    };
  } finally {
    clearTimeout(timer);
  }
}

// Serialize only filename reservation. Transfers in different tabs can run in parallel.
async function reserveOutput(folder, filename) {
  const dot = filename.lastIndexOf('.');
  return navigator.locks.request('xgif-output-name', async () => {
    for (let i = 0; ; i++) {
      const name = i ? filename.slice(0, dot) + ' (' + i + ')' + filename.slice(dot) : filename;
      try {
        await folder.getFileHandle(name);
      } catch (err) {
        if (err.name === 'TypeMismatchError') continue; // A directory already has this name.
        if (err.name !== 'NotFoundError') throw err;
        const file = await folder.getFileHandle(name, { create: true });
        if ((await file.getFile()).size === 0) return file;
      }
    }
  });
}

// A service worker cannot present a file-system consent prompt. A short-lived
// extension window supplies the user gesture and stays open until the write ends.
let approval = null;

function openFolderApproval() {
  const channel = new BroadcastChannel('xgif-destination');
  const session = { users: 0, windowId: null };
  let finish;
  const decision = new Promise((resolve) => { finish = resolve; });
  const closed = (id) => {
    if (id === session.windowId) {
      session.windowId = null;
      finish(false);
    }
  };
  chrome.windows.onRemoved.addListener(closed);
  const timer = setTimeout(() => finish(false), 60000);
  channel.onmessage = ({ data }) => {
    if (data === 'granted' || data === 'denied') finish(data === 'granted');
  };
  session.ready = chrome.windows.create({
    type: 'popup',
    url: chrome.runtime.getURL('popup.html?authorize'),
    width: 408,
    height: 290,
    focused: true,
  }).then((win) => {
    session.windowId = win.id;
    return decision;
  }).finally(() => {
    clearTimeout(timer);
    channel.close();
    chrome.windows.onRemoved.removeListener(closed);
  });
  return session;
}

async function saveToFolder(folder, filename, msg, lang) {
  let file;
  let session;
  try {
    const mode = { mode: 'readwrite' };
    let permission = await folder.queryPermission(mode);
    if (permission === 'prompt') {
      approval ||= openFolderApproval();
      session = approval;
      session.users++;
      const allowed = await session.ready;
      const current = allowed && await globalThis.__XGifFolder.read();
      if (!current || !(await current.isSameEntry(folder))) {
        throw new DOMException('Access not granted', 'NotAllowedError');
      }
      folder = current;
      permission = await folder.queryPermission(mode);
    }
    if (permission !== 'granted') {
      throw new DOMException('Directory permission expired', 'NotAllowedError');
    }
    let body;
    if (msg.dataUrl) {
      const binary = atob(msg.dataUrl.slice(GIF_DATAURL_PREFIX.length));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
      body = new Blob([bytes], { type: 'image/gif' }).stream();
    } else {
      // Stream the original video, independent of the 45 MiB GIF conversion limit.
      const response = await fetch(msg.url, { redirect: 'error' });
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (response.status !== 200 || !response.body ||
          (mime && !['video/mp4', 'application/mp4', 'application/octet-stream'].includes(mime))) {
        await response.body?.cancel();
        return { ok: false, error: bgT('errFetchFailed', null, '下载视频失败', lang) };
      }
      let bytes = 0;
      body = response.body.pipeThrough(new TransformStream({
        transform(chunk, stream) {
          bytes += chunk.byteLength;
          stream.enqueue(chunk);
        },
        flush() {
          if (!bytes) throw new Error('Empty video');
        },
      }));
    }

    file = await reserveOutput(folder, filename);
    await body.pipeTo(await file.createWritable());
    return { ok: true, completed: true, filename: file.name };
  } catch (err) {
    // A failed stream aborts its temporary write. Remove only our still-empty placeholder.
    if (file) {
      try {
        const entry = await folder.getFileHandle(file.name);
        if (await entry.isSameEntry(file) && (await entry.getFile()).size === 0) {
          await folder.removeEntry(file.name);
        }
      } catch (_) {}
    }
    const key = ['NotAllowedError', 'NotFoundError', 'SecurityError'].includes(err.name)
      ? 'errFolderAccess' : 'errFolderWrite';
    return { ok: false, error: bgT(key, null, '无法写入所选文件夹', lang) };
  } finally {
    if (session && --session.users === 0) {
      approval = null;
      if (session.windowId !== null) await chrome.windows.remove(session.windowId).catch(() => {});
    }
  }
}

async function handleDownloadFile(msg) {
  const settings = await getSettings();
  const langPref = settings.language;
  let sourceUrl = '';
  let createdBlobUrl = '';
  const hasDataUrl = typeof msg.dataUrl === 'string' && msg.dataUrl.length > 0;
  const hasUrl = typeof msg.url === 'string' && msg.url.length > 0;

  if (hasDataUrl && hasUrl) return { ok: false, error: bgT('errDownloadFailed', null, '媒体数据无效', langPref) };
  if (hasDataUrl) {
    const check = validateGifDataUrl(msg.dataUrl, msg.mode);
    if (!check.ok) {
      return { ok: false, error: bgT('errDownloadFailed', null, check.reason, langPref) };
    }
  } else if (hasUrl) {
    sourceUrl = parseAllowedMediaUrl(msg.url);
  } else {
    return { ok: false, error: bgT('errDownloadFailed', null, '缺少可下载的文件数据或链接', langPref) };
  }

  const safeFile = sanitizeFilename(msg.filename, hasDataUrl ? 'x_gif.gif' : 'x_media.mp4');
  let folder;
  try {
    folder = await globalThis.__XGifFolder.read();
  } catch (_) {
    return { ok: false, error: bgT('errFolderAccess', null, '请重新选择文件夹', langPref) };
  }
  if (folder) {
    const source = hasDataUrl ? { dataUrl: msg.dataUrl } : { url: sourceUrl };
    return saveToFolder(folder, safeFile, source, langPref);
  }
  const relative = folder === undefined ? settings.subFolder : '';
  const safePath = relative ? relative + '/' + safeFile : safeFile;

  if (hasDataUrl) {
    // Use a blob URL for large GIFs sent through Chrome's downloads API.
    try {
      createdBlobUrl = await createBlobUrlInOffscreen(msg.dataUrl);
      sourceUrl = createdBlobUrl;
    } catch (err) {
      if (msg.dataUrl.length <= DIRECT_DATA_URL_SAFE_LIMIT) {
        sourceUrl = msg.dataUrl;
      } else {
        return {
          ok: false,
          error: err?.message || bgT('errDownloadFailed', null, '高清动图生成下载链接失败', langPref),
        };
      }
    }
  }

  let downloadId;
  try {
    downloadId = await chrome.downloads.download({
      url: sourceUrl,
      filename: safePath,
      saveAs: false,
      conflictAction: 'uniquify',
    });
  } catch (err) {
    if (createdBlobUrl) {
      await revokeBlobUrlInOffscreen(createdBlobUrl);
    }
    return {
      ok: false,
      error: err?.message || bgT('errDownloadFailed', null, '触发浏览器下载失败', langPref),
    };
  }

  if (createdBlobUrl) {
    await trackBlobDownload(downloadId, createdBlobUrl);
  }

  const finalState = await waitForDownloadEnd(downloadId);
  if (createdBlobUrl && (finalState === 'complete' || finalState === 'interrupted')) {
    await cleanupBlobForDownload(downloadId);
  }
  if (finalState === 'interrupted') {
    return {
      ok: false,
      canceled: true,
      downloadId,
      filename: safePath,
      error: bgT('errDownloadCanceled', null, '下载已被取消或中断', langPref),
    };
  }

  return {
    ok: true,
    downloadId,
    filename: safePath,
    completed: finalState === 'complete',
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    !message ||
    typeof message !== 'object' ||
    message.target === 'offscreen' ||
    typeof message.type !== 'string'
  ) {
    return false;
  }

  if (!isSameExtensionSender(sender)) {
    return false;
  }

  switch (message.type) {
    case 'FETCH_MEDIA':
      if (!isAllowedWebOrExtensionSender(sender)) {
        sendResponse({ ok: false, error: '未授权的调用来源' });
        return false;
      }
      handleFetchMedia(message.url)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || '拉取媒体异常' }));
      return true;

    case 'DOWNLOAD_FILE':
      if (!isAllowedWebOrExtensionSender(sender)) {
        sendResponse({ ok: false, error: '未授权的调用来源' });
        return false;
      }
      handleDownloadFile(message)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || '下载文件异常' }));
      return true;

    case 'GET_SETTINGS':
      if (!isAllowedWebOrExtensionSender(sender)) {
        sendResponse({ ok: false, error: '未授权的调用来源' });
        return false;
      }
      getSettings()
        .then((settings) =>
          sendResponse({
            ok: true,
            settings,
            subFolder: settings.subFolder,
            enableOnVideos: settings.enableOnVideos,
            language: settings.language,
          })
        )
        .catch((err) => sendResponse({ ok: false, error: err?.message || '读取设置失败' }));
      return true;

    case 'SAVE_SETTINGS': {
      if (!isExtensionPageSender(sender)) {
        sendResponse({ ok: false, error: '仅允许在扩展页面修改设置' });
        return false;
      }
      const incoming =
        message.settings && typeof message.settings === 'object'
          ? message.settings
          : {
              ...(message.subFolder !== undefined ? { subFolder: message.subFolder } : {}),
              ...(message.enableOnVideos !== undefined
                ? { enableOnVideos: message.enableOnVideos }
                : {}),
              ...(message.language !== undefined ? { language: message.language } : {}),
            };
      saveSettings(incoming)
        .then((settings) =>
          sendResponse({
            ok: true,
            settings,
            subFolder: settings.subFolder,
            enableOnVideos: settings.enableOnVideos,
            language: settings.language,
          })
        )
        .catch((err) => sendResponse({ ok: false, error: err?.message || '保存设置失败' }));
      return true;
    }

    default:
      return false;
  }
});
