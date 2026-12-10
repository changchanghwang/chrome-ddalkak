const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const job = await chrome.runtime.sendMessage({ type: 'pending-image-copy', tabId: tab?.id });
if (job?.id) {
  const section = document.querySelector('#image-job');
  const button = document.querySelector('#confirm-image-copy');
  section.hidden = false;
  document.body.classList.add('copying');
  document.body.hidden = false;
  const completion = { type: 'finish-image-copy', ticket: job.ticket, tabId: tab.id };
  const cancelled = () => chrome.runtime.sendMessage({ ...completion, ok: false }).catch(() => {});
  window.addEventListener('pagehide', cancelled, { once: true });
  setTimeout(() => window.close(), 25000);
  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const db = await (await import('./drafts.js')).draftDatabase;
      const blob = await new Promise((resolve, reject) => {
        const request = db.transaction('captures').objectStore('captures').get('clipboard:' + job.id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (blob?.type !== 'image/png') throw new Error('이미지가 만료됐습니다.');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      window.removeEventListener('pagehide', cancelled);
      await chrome.runtime.sendMessage({ ...completion, ok: true });
      window.close();
    } catch {
      section.querySelector('p').textContent = '버튼을 눌러 이미지를 복사하세요.';
      button.hidden = false;
      if (!document.hasFocus()) window.addEventListener('focus', () => button.click(), { once: true });
    } finally {
      button.disabled = false;
    }
  };
  button.click();
} else {
  document.body.hidden = false;
  const status = document.querySelector('#status');
  const commands = await chrome.commands.getAll();
  const platform = await chrome.runtime.getPlatformInfo();
  document.querySelectorAll('[data-command]').forEach(button => {
    const name = button.dataset.command;
    const shortcut = commands.find(command => command.name === name)?.shortcut;
    const key = button.querySelector('kbd');
    const scope = button.querySelector('small');
    if (name === 'capture' || platform.os !== 'mac') {
      key.textContent = shortcut || (name === 'capture' && platform.os === 'mac' ? '⌘⇧2' : '미지정');
      scope.textContent = shortcut ? 'Chrome 등록됨' : 'Chrome 등록 필요';
    } else {
      scope.textContent = shortcut ? 'Chrome 등록 키 ' + shortcut : 'Chrome 미지정';
      key.setAttribute('aria-label', '웹페이지 단축키 ' + key.textContent);
      scope.prepend('웹페이지 단축키 · ');
    }
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const response = await chrome.runtime.sendMessage({ type: 'run-command', command: name });
        if (!response?.ok) throw new Error(response?.error || '다시 시도해 주세요.');
        if (name === 'copy-url') status.textContent = '주소를 복사했습니다.';
        else window.close();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  });
  if (!commands.find(command => command.name === 'capture')?.shortcut) {
    status.textContent = '단축키 설정에서 캡처 키를 지정하세요.';
  }

  document.querySelector('#library').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('studio.html') }));
  document.querySelector('#settings').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}
