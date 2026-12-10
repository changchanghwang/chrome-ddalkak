if (navigator.platform.startsWith('Mac')) {
  globalThis.__ddalkakShortcuts?.abort();
  const events = new AbortController();
  globalThis.__ddalkakShortcuts = events;
  window.addEventListener('keydown', event => {
    if (!event.isTrusted || !event.metaKey || event.ctrlKey || event.shiftKey || !chrome.runtime?.id) return;
    let command;
    if (event.altKey) {
      command = { KeyC: 'copy-url', ArrowUp: 'previous-tab', ArrowDown: 'next-tab' }[event.code];
    } else if (event.code === 'KeyD') {
      command = 'duplicate-tab';
    }
    if (!command) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat && (command === 'copy-url' || command === 'duplicate-tab')) return;
    chrome.runtime.sendMessage({ type: 'page-shortcut', command }).catch(() => {});
  }, { capture: true, signal: events.signal });
}
