import { draftDatabase } from './drafts.js';

let commandQueue = Promise.resolve();
const tabChanges = new Map();
const feedbackTimers = new Map();
const imageCopies = new Map();
chrome.tabs.onActivated.addListener(({ windowId }) => tabChanges.set(windowId, (tabChanges.get(windowId) || 0) + 1));
chrome.windows.onRemoved.addListener(windowId => tabChanges.delete(windowId));

class Shortcuts {
  static async run(command, tab) {
    if (!tab?.id) throw new Error('사용할 탭을 찾을 수 없습니다.');
    switch (command) {
      case 'capture': {
        const token = crypto.randomUUID();
        const target = { tabId: tab.id };
        try {
          const [frame] = await chrome.scripting.executeScript({
            target,
            func: token => {
              const editor = globalThis.__ddalkakEditorOverlay;
              if (editor?.host.isConnected && (editor.dialog.open || editor.dialog.matches(':popover-open'))) {
                editor.frame.focus({ preventScroll: true });
                return true;
              }
              const picker = globalThis.__ddalkakPicker;
              if (picker?.finishing && !picker.surface.hasAttribute('data-error')) return true;
              globalThis.__ddalkakCaptureToken = token;
              return false;
            },
            args: [token],
          });
          if (frame.result) return;
          await Capture.releaseEditor(tab.id);
          await chrome.storage.session.set({ ['picker:' + tab.id]: { token, documentId: frame.documentId } });
          await chrome.scripting.executeScript({ target: { ...target, documentIds: [frame.documentId] }, files: ['picker.js'] });
        } catch {
          throw new Error('이 페이지에서는 캡처를 시작할 수 없습니다. 일반 웹페이지에서 실행해 주세요.');
        }
        break;
      }
      case 'copy-url': {
        const text = tab.pendingUrl || tab.url;
        if (!text) throw new Error('현재 탭의 주소를 읽을 수 없습니다.');
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        if (!contexts.length) {
          await chrome.offscreen.createDocument({
            url: 'offscreen.html',
            reasons: ['CLIPBOARD'],
            justification: '단축키를 누른 탭의 주소를 클립보드에 복사합니다.',
          });
        }
        const result = await chrome.runtime.sendMessage({ type: 'write-clipboard', text });
        if (!result?.ok) throw new Error('클립보드에 주소를 복사할 수 없습니다.');
        await Shortcuts.feedback(tab.id, '주소를 복사했습니다.', true);
        break;
      }
      case 'previous-tab':
      case 'next-tab': {
        const [all, collapsed] = await Promise.all([
          chrome.tabs.query({ windowId: tab.windowId }),
          chrome.tabGroups.query({ windowId: tab.windowId, collapsed: true }),
        ]);
        const hidden = new Set(collapsed.map(group => group.id));
        const tabs = all.filter(item => item.active || !hidden.has(item.groupId)).sort((a, b) => a.index - b.index);
        const index = tabs.findIndex(item => item.active);
        if (index < 0 || tabs.length < 2) break;
        const step = command === 'next-tab' ? 1 : -1;
        await chrome.tabs.update(tabs[(index + step + tabs.length) % tabs.length].id, { active: true });
        break;
      }
      case 'duplicate-tab':
        await chrome.tabs.duplicate(tab.id);
        break;
      default:
        throw new Error('알 수 없는 단축키입니다.');
    }
  }

  static enqueue(command, tab) {
    const task = commandQueue.then(async () => {
      const current = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      return Shortcuts.run(command, current);
    });
    commandQueue = task.catch(() => {});
    return task;
  }

  static async feedback(tabId, title, ok) {
    clearTimeout(feedbackTimers.get(tabId));
    await Promise.all([
      chrome.tabs.sendMessage(tabId, { type: 'shortcut-feedback', ok, title }, { frameId: 0 }).catch(() => {}),
      chrome.action.setBadgeText({ tabId, text: ok ? '✓' : '!' }),
      chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? '#244e3c' : '#943e29' }),
      chrome.action.setTitle({ tabId, title }),
    ]);
    feedbackTimers.set(tabId, setTimeout(() => {
      feedbackTimers.delete(tabId);
      chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      chrome.action.setTitle({ tabId, title: '딸깍' }).catch(() => {});
    }, ok ? 1600 : 8000));
  }
}

class Capture {
  static async selection({ token, rect, viewport }, sender) {
    const tab = sender.tab;
    if (sender.frameId !== 0 || !tab || !token) throw new Error('캡처를 다시 시작해 주세요.');
    const key = 'picker:' + tab.id;
    const picker = (await chrome.storage.session.get(key))[key];
    if (picker?.token !== token || picker.documentId !== sender.documentId) throw new Error('캡처를 다시 시작해 주세요.');
    await chrome.storage.session.remove(key);
    const { x, y, width, height } = rect;
    if (![x, y, width, height, viewport.width, viewport.height].every(Number.isFinite) ||
        width <= 0 || height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
      throw new Error('캡처할 영역을 다시 선택해 주세요.');
    }
    const change = tabChanges.get(tab.windowId);
    if (!(await chrome.tabs.get(tab.id)).active) throw new Error('캡처할 탭으로 돌아와 다시 선택해 주세요.');
    const data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, documentIds: [sender.documentId] },
      func: () => ({
        width: innerWidth / visualViewport.scale,
        height: innerHeight / visualViewport.scale,
        pixelRatio: devicePixelRatio * visualViewport.scale,
        offsetLeft: visualViewport.offsetLeft,
        offsetTop: visualViewport.offsetTop,
      }),
    });
    if (change !== tabChanges.get(tab.windowId) || !(await chrome.tabs.get(tab.id)).active ||
        frame.result.width !== viewport.width || frame.result.height !== viewport.height) {
      throw new Error('캡처 중 화면이 바뀌었습니다. 다시 선택해 주세요.');
    }

    const bitmap = await createImageBitmap(await (await fetch(data)).blob());
    let blob;
    try {
      const { pixelRatio } = frame.result;
      // Chrome rounds innerWidth and innerHeight to whole CSS pixels at fractional zoom.
      const nativeSize = Math.abs(bitmap.width - viewport.width * pixelRatio) <= pixelRatio &&
                         Math.abs(bitmap.height - viewport.height * pixelRatio) <= pixelRatio;
      const sx = nativeSize ? pixelRatio : bitmap.width / viewport.width;
      const sy = nativeSize ? pixelRatio : bitmap.height / viewport.height;
      // A device emulator can expose a layout larger than the actual captured surface.
      if (Math.abs(sx - sy) * Math.min(viewport.width, viewport.height) > Math.max(2, sx + sy)) {
        throw new Error('캡처 화면과 페이지 크기가 다릅니다. 화면 크기나 기기 에뮬레이션을 확인해 주세요.');
      }
      const left = Math.max(0, Math.floor(x * sx));
      const top = Math.max(0, Math.floor(y * sy));
      const right = Math.min(bitmap.width, Math.ceil((x + width) * sx));
      const bottom = Math.min(bitmap.height, Math.ceil((y + height) * sy));
      if (right <= left || bottom <= top) throw new Error('화면에 보이는 영역을 선택해 주세요.');
      const canvas = new OffscreenCanvas(right - left, bottom - top);
      canvas.getContext('2d').drawImage(bitmap, -left, -top);
      blob = await canvas.convertToBlob({ type: 'image/png' });
    } finally {
      bitmap.close();
    }

    const db = await draftDatabase;
    const id = crypto.randomUUID();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('captures', 'readwrite');
      tx.objectStore('captures').add({ blob, title: tab.title, url: sender.url, createdAt: Date.now() }, id);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const editor = { id, key: crypto.randomUUID(), sourceDocument: sender.documentId };
    const target = { tabId: tab.id, documentIds: [sender.documentId] };
    try {
      await chrome.storage.session.set({ ['editor:' + tab.id]: editor });
      await chrome.scripting.executeScript({
        target,
        func: selection => { globalThis.__ddalkakEditor = selection; },
        args: [{ id, key: editor.key, rect: { x: x + frame.result.offsetLeft, y: y + frame.result.offsetTop, width, height } }],
      });
      const [opened] = await chrome.scripting.executeScript({ target, files: ['editor-overlay.js'] });
      if (!opened.result?.ok) throw new Error(opened.result?.error || '캡처 메뉴를 열 수 없습니다.');
    } catch (error) {
      db.transaction('captures', 'readwrite').objectStore('captures').delete(id);
      await Capture.releaseEditor(tab.id, id);
      throw error;
    }
  }

  static async editorMessage(message, sender) {
    const tabId = sender.tab?.id;
    const slot = 'editor:' + tabId;
    const state = (await chrome.storage.session.get(slot))[slot];
    if (!state || state.id !== message.id || state.key !== message.key) throw new Error('편집 세션이 만료됐습니다.');
    const source = sender.frameId === 0 && sender.documentId === state.sourceDocument;
    if (source && message.type === 'editor-pagehide') return Capture.releaseEditor(tabId, state.id);
    if (source && message.type === 'request-editor-close') {
      if (state.editorDocument) {
        const answer = await chrome.tabs.sendMessage(tabId, message, { documentId: state.editorDocument }).catch(() => null);
        if (answer?.ok) return;
      }
      // A frame that never loaded its editor cannot have unsaved brush strokes.
    } else {
      if (!(sender.frameId > 0) || sender.url?.split('#')[0] !== chrome.runtime.getURL('studio.html')) {
        throw new Error('편집기를 열 수 없습니다.');
      }
      if (message.type === 'open-capture-editor' && !state.editorDocument) {
        await chrome.storage.session.set({ [slot]: { ...state, editorDocument: sender.documentId } });
        return;
      }
      if (sender.documentId !== state.editorDocument) throw new Error('편집기를 다시 열어 주세요.');
      if (message.type === 'open-capture-editor') return;
      if (message.type === 'edit-selected-capture') {
        const answer = await chrome.tabs.sendMessage(tabId, { type: 'show-editor', id: state.id, key: state.key },
          { documentId: state.sourceDocument });
        if (!answer?.ok) throw new Error('편집기를 열 수 없습니다.');
        return;
      }
      if (message.type === 'copy-editor-image') {
        if (imageCopies.has(tabId)) throw new Error('이미지를 복사하고 있습니다.');
        const completed = new Promise(resolve => imageCopies.set(tabId, { id: state.id, ticket: crypto.randomUUID(), resolve }));
        const timeout = setTimeout(() => imageCopies.get(tabId)?.resolve(false), 25000);
        try {
          await chrome.action.openPopup({ windowId: sender.tab.windowId });
          if (!await completed) throw new Error('이미지를 복사하지 못했습니다. 다시 시도해 주세요.');
        } finally {
          clearTimeout(timeout);
          imageCopies.delete(tabId);
          (await draftDatabase).transaction('captures', 'readwrite').objectStore('captures').delete('clipboard:' + state.id);
        }
        return;
      }
      if (message.type === 'capture-action-error') {
        const errors = { copy: '이미지를 복사하지 못했습니다.', save: '라이브러리에 저장하지 못했습니다.', edit: '편집기를 열지 못했습니다.' };
        if (!Object.hasOwn(errors, message.action)) throw new Error('알 수 없는 캡처 작업입니다.');
        await Shortcuts.feedback(tabId, errors[message.action] + ' 다시 시도해 주세요.', false);
        return;
      }
      if (message.type === 'finish-capture-action') {
        if (!['copy', 'save'].includes(message.action)) throw new Error('알 수 없는 캡처 작업입니다.');
      } else if (message.type !== 'close-capture-editor') {
        throw new Error('알 수 없는 편집 요청입니다.');
      }
    }
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'dismiss-editor', id: state.id, key: state.key },
        { documentId: state.sourceDocument });
    } finally {
      await Capture.releaseEditor(tabId, state.id);
    }
    if (message.type === 'finish-capture-action') {
      const title = message.action === 'copy' ? '클립보드에 이미지를 복사했습니다.' : '라이브러리에 저장했습니다.';
      await Shortcuts.feedback(tabId, title, true);
    }
  }

  static async releaseEditor(tabId, expectedId) {
    const slot = 'editor:' + tabId;
    const state = (await chrome.storage.session.get(slot))[slot];
    if (!state || (expectedId && state.id !== expectedId)) return;
    await chrome.storage.session.remove(slot);
    imageCopies.get(tabId)?.resolve(false);
    const store = (await draftDatabase).transaction('captures', 'readwrite').objectStore('captures');
    store.delete(state.id);
    store.delete('clipboard:' + state.id);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  // Manifest content scripts normally start with the next navigation.
  const [script] = chrome.runtime.getManifest().content_scripts;
  const tabs = await chrome.tabs.query({ url: script.matches, discarded: false });
  await Promise.allSettled(tabs.map(tab => chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true }, files: script.js, injectImmediately: true,
  })));
});

chrome.runtime.onStartup.addListener(async () => {
  // Only explicitly saved images belong to the permanent library.
  (await draftDatabase).transaction('captures', 'readwrite').objectStore('captures').clear();
});
chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove('picker:' + tabId).catch(console.error);
  Capture.releaseEditor(tabId).catch(console.error);
});

chrome.commands.onCommand.addListener((command, tab) => {
  Shortcuts.enqueue(command, tab).catch(error => {
    if (tab?.id) Shortcuts.feedback(tab.id, error.message, false).catch(() => {});
  });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (sender.url === chrome.runtime.getURL('popup.html')) {
    const job = imageCopies.get(message.tabId);
    if (message.type === 'pending-image-copy') {
      reply(job ? { id: job.id, ticket: job.ticket } : {});
      return;
    }
    if (message.type === 'finish-image-copy' && job && job.ticket === message.ticket) {
      job.resolve(message.ok === true);
      reply({ ok: true });
      return;
    }
  }
  let task;
  if (message.type === 'capture-selection') {
    task = Capture.selection(message, sender);
  } else if (['open-capture-editor', 'close-capture-editor', 'request-editor-close', 'copy-editor-image', 'editor-pagehide',
              'edit-selected-capture', 'finish-capture-action', 'capture-action-error'].includes(message.type)) {
    task = Capture.editorMessage(message, sender);
  } else if (message.type === 'page-shortcut' && sender.tab?.active &&
             ['copy-url', 'previous-tab', 'next-tab', 'duplicate-tab'].includes(message.command)) {
    task = Shortcuts.enqueue(message.command, sender.tab).catch(error => {
      Shortcuts.feedback(sender.tab.id, error.message, false).catch(() => {});
      throw error;
    });
  } else if (message.type === 'run-command' && sender.url === chrome.runtime.getURL('popup.html')) {
    task = Shortcuts.enqueue(message.command);
  } else {
    return;
  }
  task.then(() => reply({ ok: true }), error => reply({ ok: false, error: error.message }));
  return true;
});
