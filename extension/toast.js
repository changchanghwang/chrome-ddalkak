if (window === top && !globalThis.__ddalkakToastInstalled) {
  globalThis.__ddalkakToastInstalled = true;
  let host;
  let dismissTimer;
  let announceTimer;

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'shortcut-feedback' ||
        typeof message.title !== 'string' || !message.title || typeof message.ok !== 'boolean') return;

    clearTimeout(dismissTimer);
    clearTimeout(announceTimer);
    host?.remove();
    host = document.createElement('div');
    host.dataset.ddalkakToast = '';
    host.style.setProperty('all', 'initial', 'important');
    host.style.setProperty('position', 'fixed', 'important');
    host.style.setProperty('pointer-events', 'none', 'important');

    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      #notice:popover-open {
        position: fixed; inset: auto auto max(24px, env(safe-area-inset-bottom)) 50%;
        transform: translateX(-50%); margin: 0; padding: 10px 15px;
        box-sizing: border-box; width: max-content; max-width: min(440px, calc(100vw - 24px));
        display: flex; align-items: center; gap: 9px; border: 1px solid #537e65;
        border-radius: 12px; background: #203c30; color: #fff;
        box-shadow: 0 5px 18px #15221c38; font: 600 14px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
        direction: ltr; text-align: start; overflow-wrap: anywhere; pointer-events: none;
      }
      #notice::backdrop { background: transparent; pointer-events: none; }
      [aria-hidden] {
        flex: none; display: grid; place-items: center; width: 20px; height: 20px;
        border-radius: 50%; background: #ccebc9; color: #173a2b; font-weight: 800;
      }
      [role="alert"] [aria-hidden] { background: #ffd7b4; color: #4b240f; }
      @media (prefers-reduced-motion: no-preference) {
        #notice:popover-open { animation: appear .12s ease-out; }
        @keyframes appear { from { opacity: 0; } to { opacity: 1; } }
      }
    `);
    shadow.adoptedStyleSheets = [sheet];

    const notice = document.createElement('div');
    notice.id = 'notice';
    notice.lang = 'ko';
    notice.popover = 'manual';
    notice.setAttribute('role', message.ok ? 'status' : 'alert');
    notice.setAttribute('aria-atomic', 'true');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = message.ok ? '✓' : '!';
    const label = document.createElement('span');
    notice.append(icon, label);
    shadow.append(notice);

    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    const parent = focused?.closest(':modal') || document.querySelector(':modal') ||
      document.fullscreenElement || document.documentElement;
    parent.append(host);
    notice.showPopover();
    // Give assistive technology a live region before setting its announcement.
    announceTimer = setTimeout(() => { label.textContent = message.title; }, 35);
    dismissTimer = setTimeout(() => {
      host.remove();
      host = null;
    }, message.ok ? 2400 : 6500);
    reply({ ok: true });
  });
}
