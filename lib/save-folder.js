// Extension pages and the service worker share this origin. Never send a directory
// handle to a content script, or serialize it through chrome.storage.sync.
(() => {
  'use strict';

  function access(mode, handle) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('xgif-files', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('settings');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction('settings', mode);
          const store = tx.objectStore('settings');
          const request = mode === 'readonly'
            ? store.get('destination')
            : store.put(handle, 'destination');
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error || request.error);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

  // Undefined keeps the previous relative subfolder until the user makes a
  // local choice. Null explicitly selects Chrome's default download directory.
  const read = () => access('readonly');

  function mount(tr) {
    const pick = document.getElementById('pickFolder');
    const reset = document.getElementById('resetFolder');
    const grant = document.getElementById('grantFolder');
    const approval = location.search === '?authorize';
    document.documentElement.classList.toggle('approval', approval);
    const label = document.getElementById('folderName');
    const action = document.getElementById('folderAction');
    const status = document.getElementById('folderStatus');
    const changes = new BroadcastChannel('xgif-destination');
    let legacy = '';
    let handle;
    let busy = false;
    let revision = 0;

    async function refresh(subFolder = legacy) {
      legacy = subFolder;
      const seq = ++revision;
      const current = await read();
      const permission = current ? await current.queryPermission({ mode: 'readwrite' }) : 'granted';
      if (seq !== revision) return;
      handle = current;
      const oldPath = current === undefined ? legacy : '';
      const custom = Boolean(current || oldPath);
      label.textContent = current ? current.name : tr('folderDefault') + (oldPath ? ' / ' + oldPath : '');
      label.title = label.textContent;
      action.textContent = tr(permission === 'denied' ? 'folderReselect' : custom ? 'folderChange' : 'folderChoose');
      grant.hidden = permission !== 'prompt';
      grant.textContent = tr('folderGrant');
      reset.hidden = !custom;
      reset.title = tr('folderReset');
      reset.setAttribute('aria-label', reset.title);
      status.dataset.state = permission;
      status.textContent = permission === 'prompt' ? tr('folderPrompt') :
        permission === 'denied' ? tr('errFolderAccess') : '';
      pick.disabled = busy || approval;
      if (approval && (!current || permission === 'denied')) {
        changes.postMessage('denied');
      } else if (approval && permission === 'granted') {
        status.textContent = tr('toastDownloading');
        changes.postMessage('granted');
      }
    }

    // Request access to the stored handle directly from the user's click.
    // Choosing a different directory is a separate, explicit action.
    grant.addEventListener('click', async () => {
      if (!handle || busy) return;
      busy = grant.disabled = pick.disabled = reset.disabled = true;
      try {
        const result = await handle.requestPermission({ mode: 'readwrite' });
        if (result !== 'granted') {
          status.dataset.state = 'denied';
          status.textContent = tr('errFolderAccess');
          if (approval) changes.postMessage('denied');
          return;
        }
        await refresh();
        if (!approval) changes.postMessage('changed');
      } catch (_) {
        status.dataset.state = 'denied';
        status.textContent = tr('errFolderAccess');
        if (approval) changes.postMessage('denied');
      } finally {
        busy = grant.disabled = reset.disabled = false;
        pick.disabled = approval;
      }
    });

    async function change(useDefault) {
      if (busy) return;
      busy = pick.disabled = grant.disabled = reset.disabled = true;
      try {
        // Keep the native picker in the original click's user activation.
        const chosen = useDefault ? null : await window.showDirectoryPicker({
          id: 'xgif-output', mode: 'readwrite', startIn: handle || 'downloads',
        });
        if (chosen && await chosen.queryPermission({ mode: 'readwrite' }) === 'denied') {
          status.textContent = tr('errFolderAccess');
          return;
        }
        await access('readwrite', chosen);
        changes.postMessage('changed');
        await refresh();
      } catch (err) {
        if (err.name !== 'AbortError') {
          status.textContent = tr(err.name === 'NotAllowedError' ? 'errFolderAccess' : 'popupSaveFailed');
        }
      } finally {
        busy = pick.disabled = grant.disabled = reset.disabled = false;
      }
    }

    pick.addEventListener('click', () => change(false));
    reset.addEventListener('click', () => change(true));
    const update = (subFolder) => refresh(subFolder).catch(() => {
      // Keep reset and reselection available if a stored handle has become unreadable.
      if (approval) changes.postMessage('denied');
      handle = undefined;
      grant.hidden = true;
      label.textContent = tr('errFolderAccess');
      action.textContent = tr('folderReselect');
      reset.hidden = false;
      reset.title = tr('folderReset');
      pick.disabled = false;
    });
    window.addEventListener('focus', () => {
      if (handle && !busy && !approval) update();
    });
    changes.onmessage = ({ data }) => {
      if (data === 'changed' || (!approval && data === 'granted')) update();
    };
    return update;
  }

  globalThis.__XGifFolder = { read, mount };
})();
