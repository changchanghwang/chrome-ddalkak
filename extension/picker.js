{
  class CapturePicker {
    constructor(token) {
      this.token = token;
      this.events = new AbortController();
      this.previousFocus = document.activeElement;
      while (this.previousFocus?.shadowRoot?.activeElement) {
        this.previousFocus = this.previousFocus.shadowRoot.activeElement;
      }
      this.mount = this.previousFocus?.closest(':modal') || document.querySelector(':modal') || document.documentElement;
      this.host = document.createElement('div');
      this.host.dataset.ddalkakPicker = '';
      this.host.style.setProperty('all', 'initial', 'important');
      this.host.style.setProperty('position', 'fixed', 'important');
      const shadow = this.host.attachShadow({ mode: 'closed' });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        #surface:popover-open {
          position: fixed; inset: 0; width: auto; height: auto; margin: 0; padding: 0;
          border: 0; outline: 0; overflow: hidden; background: transparent;
          cursor: crosshair; touch-action: none; user-select: none; color-scheme: light;
          font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif;
        }
        #surface::backdrop { background: transparent; pointer-events: none; }
        #selection {
          position: absolute; box-sizing: border-box; pointer-events: none;
          outline: 1px solid #244e3c; box-shadow: inset 0 0 0 1px #dcffe4, 0 0 0 200vmax #13231a30;
          background: #a9e3b71a; transition-property: none;
        }
        @media (prefers-reduced-motion: no-preference) {
          #selection.hovering {
            transition-property: left, top, width, height;
            transition-duration: 120ms;
            transition-timing-function: cubic-bezier(.2, .7, .2, 1);
          }
        }
        #hint {
          position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%);
          box-sizing: border-box; width: max-content; max-width: calc(100% - 20px);
          background: #203c30; color: #fff; padding: 9px 15px; border-radius: 12px;
          box-shadow: 0 3px 16px #0003; pointer-events: none; text-align: center;
        }
        kbd { font: inherit; margin-left: 10px; padding: 1px 5px; border: 1px solid #abb3c1; border-radius: 4px; }
        #surface[data-error]:popover-open { pointer-events: none; }
      `);
      shadow.adoptedStyleSheets = [sheet];
      this.surface = document.createElement('div');
      this.surface.id = 'surface';
      this.surface.popover = 'manual';
      this.surface.tabIndex = -1;
      this.surface.setAttribute('role', 'dialog');
      this.surface.setAttribute('aria-label', '화면 캡처. 요소를 클릭하거나 영역을 드래그하세요. Esc 키로 취소합니다.');
      this.box = document.createElement('div');
      this.box.id = 'selection';
      this.box.hidden = true;
      this.hint = document.createElement('div');
      this.hint.id = 'hint';
      const esc = document.createElement('kbd');
      esc.textContent = 'Esc';
      this.hint.append('요소 클릭 · 영역 드래그', esc, ' 취소');
      this.surface.append(this.box, this.hint);
      shadow.append(this.surface);
      this.mount.append(this.host);
      this.surface.showPopover();
      this.surface.focus({ preventScroll: true });

      const options = { capture: true, signal: this.events.signal };
      ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'click', 'contextmenu', 'wheel']
        .forEach(type => this.surface.addEventListener(type, this, { ...options, passive: false }));
      ['keydown', 'scroll', 'resize', 'pagehide'].forEach(type => window.addEventListener(type, this, options));
      document.addEventListener('visibilitychange', this, options);
      visualViewport.addEventListener('resize', this, options);
      visualViewport.addEventListener('scroll', this, options);

      if (this.previousFocus && ![document.body, document.documentElement].includes(this.previousFocus)) {
        const bounds = this.previousFocus.getBoundingClientRect();
        this.preview(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      }
    }

    preview(x, y, hovering = false) {
      this.point = { x, y };
      const { offsetLeft, offsetTop, scale } = visualViewport;
      this.viewport = { width: innerWidth / scale, height: innerHeight / scale };
      let left = offsetLeft;
      let top = offsetTop;
      let right = left + this.viewport.width;
      let bottom = top + this.viewport.height;
      if (this.start && Math.hypot(x - this.start.x, y - this.start.y) >= 4) this.dragging = true;
      if (this.dragging) {
        left = Math.max(left, Math.min(x, this.start.x));
        top = Math.max(top, Math.min(y, this.start.y));
        right = Math.min(right, Math.max(x, this.start.x));
        bottom = Math.min(bottom, Math.max(y, this.start.y));
      } else {
        let target = document.elementsFromPoint(x, y).find(element => element !== this.host);
        while (target?.shadowRoot) {
          const child = target.shadowRoot.elementsFromPoint(x, y)
            .find(element => element !== this.host && element.getRootNode() === target.shadowRoot);
          if (!child) break;
          target = child;
        }
        if (!target) {
          this.rect = null;
          this.box.hidden = true;
          return;
        }
        const bounds = target.getBoundingClientRect();
        left = Math.max(left, bounds.left);
        top = Math.max(top, bounds.top);
        right = Math.min(right, bounds.right);
        bottom = Math.min(bottom, bounds.bottom);
        let ancestor = target.parentElement || target.getRootNode().host;
        while (ancestor && ancestor !== document.documentElement) {
          const { overflowX, overflowY } = getComputedStyle(ancestor);
          if (overflowX !== 'visible' || overflowY !== 'visible') {
            const clip = ancestor.getBoundingClientRect();
            if (overflowX !== 'visible') {
              left = Math.max(left, clip.left);
              right = Math.min(right, clip.right);
            }
            if (overflowY !== 'visible') {
              top = Math.max(top, clip.top);
              bottom = Math.min(bottom, clip.bottom);
            }
          }
          ancestor = ancestor.parentElement || ancestor.getRootNode().host;
        }
      }
      const width = right - left;
      const height = bottom - top;
      this.rect = width > 0 && height > 0 ? { x: left - offsetLeft, y: top - offsetTop, width, height } : null;
      this.box.classList.toggle('hovering', hovering && !this.box.hidden);
      this.box.hidden = !this.rect;
      Object.assign(this.box.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    }

    handleEvent(event) {
      if (!event.isTrusted) return;
      if (event.type === 'pagehide' || (event.type === 'visibilitychange' && document.hidden)) {
        this.close();
        return;
      }
      if (event.type === 'click') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (this.finishing) return;
      switch (event.type) {
        case 'pointerdown':
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault();
          event.stopPropagation();
          this.start = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
          this.surface.setPointerCapture(event.pointerId);
          this.preview(event.clientX, event.clientY);
          break;
        case 'pointermove':
          if (event.isPrimary) this.preview(event.clientX, event.clientY, !this.start);
          break;
        case 'pointerup':
          if (this.start?.pointerId !== event.pointerId || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          this.preview(event.clientX, event.clientY);
          this.start = null;
          this.dragging = false;
          if (this.rect) this.capture();
          break;
        case 'pointercancel':
          this.close();
          break;
        case 'contextmenu':
          event.preventDefault();
          event.stopPropagation();
          this.close();
          break;
        case 'keydown':
          if (event.key === 'Escape' || (event.key === 'Enter' && this.rect)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.key === 'Escape') this.close();
            else this.capture();
          }
          break;
        case 'wheel':
          if (this.start) event.preventDefault();
          break;
        case 'scroll':
        case 'resize':
          if (this.point) this.preview(this.point.x, this.point.y);
          break;
      }
    }

    async capture() {
      this.finishing = true;
      const selection = { type: 'capture-selection', token: this.token, rect: this.rect, viewport: this.viewport };
      // Let the click finish on the overlay, then paint a clean frame before capturing.
      await new Promise(requestAnimationFrame);
      if (this.events.signal.aborted) return;
      this.host.remove();
      this.previousFocus?.focus?.({ preventScroll: true });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (this.events.signal.aborted) return;
      try {
        const result = await chrome.runtime.sendMessage(selection);
        if (!result?.ok) throw new Error(result?.error || '캡처하지 못했습니다.');
        this.close();
      } catch (error) {
        if (this.events.signal.aborted) return;
        this.box.hidden = true;
        this.surface.dataset.error = '';
        this.surface.setAttribute('role', 'alert');
        this.surface.removeAttribute('aria-label');
        this.hint.textContent = error.message || '캡처하지 못했습니다. 다시 시도해 주세요.';
        (this.mount.isConnected ? this.mount : document.documentElement).append(this.host);
        this.surface.showPopover();
        setTimeout(() => this.close(), 5000);
      }
    }

    close() {
      const hadFocus = this.surface.matches(':focus');
      this.events.abort();
      this.host.remove();
      if (hadFocus) this.previousFocus?.focus?.({ preventScroll: true });
      if (globalThis.__ddalkakPicker === this) delete globalThis.__ddalkakPicker;
    }
  }

  globalThis.__ddalkakPicker?.close();
  globalThis.__ddalkakPicker = new CapturePicker(globalThis.__ddalkakCaptureToken);
}
