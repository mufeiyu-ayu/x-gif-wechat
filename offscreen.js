'use strict';

const BLOB_AUTO_REVOKE_MS = 5 * 60 * 1000;
const activeBlobs = new Map();

function dataUrlToBlob(dataUrl) {
  const prefix = 'data:image/gif;base64,';
  if (!dataUrl.startsWith(prefix) || dataUrl.length > prefix.length + 6 * 1024 * 1024) {
    throw new Error('无效的 GIF 数据');
  }
  const body = dataUrl.slice(prefix.length);
  const binary = atob(body);
  if (!binary.startsWith('GIF89a') || !binary.endsWith(';')) {
    throw new Error('不完整的 GIF89a 数据');
  }
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/gif' });
}

function revokeTrackedBlob(blobUrl) {
  if (typeof blobUrl !== 'string' || !blobUrl.startsWith('blob:')) {
    return;
  }
  const timerId = activeBlobs.get(blobUrl);
  if (timerId !== undefined) {
    clearTimeout(timerId);
    activeBlobs.delete(blobUrl);
    URL.revokeObjectURL(blobUrl);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    chrome.runtime &&
    chrome.runtime.id &&
    (!sender || sender.id !== chrome.runtime.id || sender.tab)
  ) {
    return false;
  }

  if (!message || typeof message !== 'object' || message.target !== 'offscreen') {
    return false;
  }

  if (message.type === 'CREATE_BLOB_URL') {
    try {
      if (typeof message.dataUrl !== 'string' || message.dataUrl.length === 0) {
        sendResponse({ ok: false, error: '缺少有效的 dataUrl' });
        return false;
      }
      const blob = dataUrlToBlob(message.dataUrl);
      const blobUrl = URL.createObjectURL(blob);
      const timerId = setTimeout(() => {
        activeBlobs.delete(blobUrl);
        try {
          URL.revokeObjectURL(blobUrl);
        } catch (_) {}
      }, BLOB_AUTO_REVOKE_MS);
      activeBlobs.set(blobUrl, timerId);
      sendResponse({
        ok: true,
        blobUrl,
        sizeBytes: blob.size,
        activeCount: activeBlobs.size,
      });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || '生成 Blob URL 失败' });
    }
    return false;
  }

  if (message.type === 'REVOKE_BLOB_URL') {
    try {
      revokeTrackedBlob(message.blobUrl);
      sendResponse({ ok: true, activeCount: activeBlobs.size });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || '释放 Blob URL 失败' });
    }
    return false;
  }

  if (message.type === 'GET_ACTIVE_COUNT') {
    sendResponse({ ok: true, activeCount: activeBlobs.size });
    return false;
  }

  return false;
});
