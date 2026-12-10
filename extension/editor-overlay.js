{
  class EditorOverlay {
    constructor(id, key, rect) {
      this.id = id;
      this.key = key;
      this.anchor = { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height };
      this.previousFocus = document.activeElement;
      while (this.previousFocus?.shadowRoot?.activeElement) {
        this.previousFocus = this.previousFocus.shadowRoot.activeElement;
      }
      this.mount = this.previousFocus?.closest(':modal') || document.querySelector(':modal') || document.documentElement;
      this.host = document.createElement('div');
      this.host.dataset.ddalkakMenu = '';
      this.host.style.setProperty('all', 'initial', 'important');
      this.host.style.setProperty('position', 'fixed', 'important');
      const shadow = this.host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        dialog {
          box-sizing: border-box; position: fixed; inset: 0; margin: auto; padding: 0;
          width: min(900px, calc(100vw - 32px)); height: min(680px, calc(100dvh - 32px));
          max-width: none; max-height: none; border: 1px solid #ffffff38; border-radius: 18px;
          background: #f7f7f2; color: #203c30; color-scheme: light; overflow: hidden;
          box-shadow: 0 22px 80px #081a1059; overscroll-behavior: contain;
        }
        dialog::backdrop { background: #10191399; }
        dialog[popover] {
          inset: var(--menu-y) auto auto var(--menu-x); margin: 0;
          width: var(--menu-width); height: var(--menu-height);
          border: 1px solid #d5dacd; border-radius: 10px; background: #fbfcf8;
          box-shadow: 0 3px 14px #17271d2e; overscroll-behavior: auto;
        }
        dialog[popover]::backdrop { background: transparent; pointer-events: none; }
        iframe { display: block; border: 0; width: 100%; height: 100%; }
        p {
          position: absolute; bottom: 12px; left: 12px; right: 12px; margin: 0; padding: 10px 14px;
          background: #783c2e; color: white; border-radius: 8px;
          font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
        }
        p:empty { display: none; }
        @media (max-width: 520px), (max-height: 430px) {
          dialog { width: calc(100vw - 12px); height: calc(100dvh - 12px); border-radius: 12px; }
        }
      `);
      shadow.adoptedStyleSheets = [sheet];
      this.dialog = document.createElement('dialog');
      this.dialog.popover = 'manual';
      this.dialog.setAttribute('role', 'group');
      this.dialog.setAttribute('aria-label', '캡처 작업');
      this.frame = document.createElement('iframe');
      this.frame.title = '캡처 작업';
      this.frame.allow = 'clipboard-write';
      this.frame.referrerPolicy = 'no-referrer';
      this.frame.src = chrome.runtime.getURL('studio.html#capture=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key));
      this.status = document.createElement('p');
      this.status.setAttribute('role', 'alert');
      this.dialog.append(this.frame, this.status);
      shadow.append(this.dialog);

      this.events = new AbortController();
      const options = { signal: this.events.signal };
      this.dialog.addEventListener('cancel', event => {
        event.preventDefault();
        this.requestClose();
      }, options);
      this.dialog.addEventListener('click', event => {
        if (!this.dialog.open || !event.isTrusted || event.target !== this.dialog) return;
        const bounds = this.dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX >= bounds.right ||
            event.clientY < bounds.top || event.clientY >= bounds.bottom) this.requestClose();
      }, options);
      ['wheel', 'touchmove'].forEach(type => this.dialog.addEventListener(type, event => {
        if (this.dialog.open) event.preventDefault();
      }, {
        ...options, passive: false,
      }));
      window.addEventListener('pointerdown', event => {
        if (event.isTrusted && !this.dialog.open && !event.composedPath().includes(this.host)) this.requestClose();
      }, { ...options, capture: true, passive: true });
      window.addEventListener('keydown', event => {
        if (event.isTrusted && !this.dialog.open && event.key === 'Escape' && !event.isComposing) this.requestClose();
      }, { ...options, capture: true });
      [window, visualViewport].forEach(view => ['scroll', 'resize'].forEach(type => {
        view.addEventListener(type, () => { if (!this.dialog.open) this.placeMenu(); }, { ...options, passive: true });
      }));
      window.addEventListener('pagehide', () => {
        if (chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'editor-pagehide', id, key }).catch(() => {});
        this.dismiss(false);
      }, options);
      this.onMessage = (message, sender, reply) => {
        if (sender.id !== chrome.runtime.id || message?.id !== this.id || message.key !== this.key) return;
        if (message.type === 'dismiss-editor') {
          this.dismiss(true);
          reply({ ok: true });
        } else if (message.type === 'show-editor') {
          try {
            if (!this.dialog.open) this.showEditor();
            reply({ ok: true });
          } catch {
            reply({ ok: false, error: '편집기를 열 수 없습니다. 다시 캡처해 주세요.' });
          }
        }
      };
    }

    open() {
      this.mount.append(this.host);
      this.placeMenu();
      this.dialog.showPopover();
      if (this.host.getRootNode().activeElement === this.host) {
        this.frame.blur();
        this.previousFocus?.focus?.({ preventScroll: true });
      }
      chrome.runtime.onMessage.addListener(this.onMessage);
    }

    placeMenu() {
      const { offsetLeft, offsetTop, width, height } = visualViewport;
      const menuWidth = Math.max(1, Math.min(176, width - 12));
      const menuHeight = Math.max(1, Math.min(44, height - 12));
      const left = this.anchor.x - scrollX + (this.anchor.width - menuWidth) / 2;
      const top = this.anchor.y - scrollY;
      const below = top + this.anchor.height + 8;
      const bottomEdge = offsetTop + height - menuHeight - 6;
      const y = below <= bottomEdge ? below : top - menuHeight - 8;
      this.dialog.style.setProperty('--menu-x', Math.max(offsetLeft + 6, Math.min(left, offsetLeft + width - menuWidth - 6)) + 'px');
      this.dialog.style.setProperty('--menu-y', Math.max(offsetTop + 6, Math.min(y, bottomEdge)) + 'px');
      this.dialog.style.setProperty('--menu-width', menuWidth + 'px');
      this.dialog.style.setProperty('--menu-height', menuHeight + 'px');
    }

    showEditor() {
      this.scroll = { left: scrollX, top: scrollY, behavior: 'instant' };
      this.dialog.hidePopover();
      this.dialog.removeAttribute('popover');
      this.dialog.setAttribute('role', 'dialog');
      this.dialog.setAttribute('aria-label', '캡처 편집기');
      this.dialog.showModal();
      delete this.host.dataset.ddalkakMenu;
      this.host.dataset.ddalkakEditor = '';
      this.frame.title = '캡처 편집기';
      this.frame.focus({ preventScroll: true });
    }

    async requestClose() {
      if (this.closing) return;
      this.closing = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'request-editor-close', id: this.id, key: this.key });
        if (!result?.ok) throw new Error(result?.error || '편집기를 닫지 못했습니다. 다시 시도해 주세요.');
      } catch (error) {
        if (!chrome.runtime?.id) this.dismiss(true);
        else this.status.textContent = error.message;
      } finally {
        this.closing = false;
      }
    }

    dismiss(restore) {
      const modal = this.dialog.open;
      const hadFocus = this.host.getRootNode().activeElement === this.host;
      this.events.abort();
      if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(this.onMessage);
      if (modal) this.dialog.close();
      this.host.remove();
      if (restore && (modal || hadFocus)) {
        if (this.previousFocus?.isConnected) this.previousFocus.focus?.({ preventScroll: true });
      }
      if (restore && modal && (scrollX !== this.scroll.left || scrollY !== this.scroll.top)) window.scrollTo(this.scroll);
      if (globalThis.__ddalkakEditorOverlay === this) delete globalThis.__ddalkakEditorOverlay;
    }
  }

  const { id, key, rect } = globalThis.__ddalkakEditor || {};
  delete globalThis.__ddalkakEditor;
  const current = globalThis.__ddalkakEditorOverlay;
  let result;
  if (window !== top || typeof id !== 'string' || !id || typeof key !== 'string' || !key ||
      !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) {
    result = { ok: false, error: '캡처 편집기를 다시 열어 주세요.' };
  } else if (current?.host.isConnected && (current.dialog.open || (current.id === id && current.key === key))) {
    if (current.dialog.open) current.frame.focus({ preventScroll: true });
    result = current.id === id && current.key === key ? { ok: true } : { ok: false, error: '열려 있는 캡처 편집기를 먼저 닫아 주세요.' };
  } else {
    current?.dismiss(false);
    const editor = new EditorOverlay(id, key, rect);
    try {
      editor.open();
      globalThis.__ddalkakEditorOverlay = editor;
      result = { ok: true };
    } catch {
      editor.dismiss(true);
      result = { ok: false, error: '이 페이지에서 캡처 편집기를 열 수 없습니다.' };
    }
  }
  result;
}
