const embedded = window !== window.top;
const parameters = new URLSearchParams(location.hash.slice(1));
const draftId = parameters.get('capture');
const key = parameters.get('key');
const savedId = embedded ? null : new URLSearchParams(location.search).get('saved');
let ui, libraryDatabase;

class CaptureResult {
  constructor(record) {
    this.record = record;
    this.savedId = savedId;
    this.strokes = [];
    this.savedStroke = savedId ? undefined : null;
    this.tool = 'pen';
  }

  openEditor(bitmap) {
    this.bitmap = bitmap;
    this.canvas = ui['canvas-template'].content.firstElementChild.cloneNode(true);
    ui['canvas-template'].replaceWith(this.canvas);
    this.context = this.canvas.getContext('2d');
    this.canvas.width = bitmap.width;
    this.canvas.height = bitmap.height;
    ui.source.textContent = [this.record.title, this.record.url].filter(Boolean).join(' · ');
    ui.source.title = ui.source.textContent;
    ui.edit.after(ui.status);
    ui.dimensions.textContent = bitmap.width + ' × ' + bitmap.height + ' px · PNG';
    ui.capture.hidden = false;
    this.refresh();
    this.paint();

    ui.edit.onclick = () => {
      const enter = ui.tools.hidden;
      ui.tools.hidden = !enter;
      ui['drawing-hint'].hidden = !enter;
      ui.edit.setAttribute('aria-expanded', enter);
      ui.edit.textContent = enter ? '편집 마침' : '편집';
      this.canvas.classList.toggle('editing', enter);
      if (enter) ui.tools.querySelector('[aria-pressed="true"]').focus();
    };
    const tools = ui.tools.querySelectorAll('[data-tool]');
    tools.forEach(button => {
      button.onclick = () => {
        this.tool = button.dataset.tool;
        tools.forEach(tool => tool.setAttribute('aria-pressed', tool === button));
      };
    });
    ui.undo.onclick = () => {
      this.strokes.pop();
      this.paint();
      this.refresh();
    };
    this.canvas.onpointerdown = this.canvas.onpointermove = this.canvas.onpointerup = event => {
      if (ui.tools.hidden || !event.isPrimary) return;
      const starting = event.type === 'pointerdown';
      if (starting ? event.button !== 0 : this.active?.pointerId !== event.pointerId) return;
      const bounds = this.canvas.getBoundingClientRect();
      const point = {
        x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)) * this.canvas.width,
        y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)) * this.canvas.height
      };
      if (starting) {
        ui.status.textContent = '';
        this.canvas.setPointerCapture(event.pointerId);
        this.active = {
          tool: this.tool, color: ui.color.value, width: 3 * this.canvas.width / bounds.width,
          start: point, end: point, path: new Path2D(), pointerId: event.pointerId
        };
        this.active.path.moveTo(point.x, point.y);
      } else {
        this.active.end = point;
        this.active.path.lineTo(point.x, point.y);
      }
      if (event.type === 'pointerup') {
        const { start, tool } = this.active;
        if (tool === 'pen' || start.x !== point.x || start.y !== point.y) this.strokes.push(this.active);
        this.active = null;
        this.refresh();
      }
      if (!this.frame) this.frame = requestAnimationFrame(() => this.paint());
    };
    this.canvas.onlostpointercapture = () => {
      if (!this.active) return;
      this.active = null;
      this.paint();
    };
    document.addEventListener('keydown', event => {
      if (ui['delete-dialog'].open || ui.tools.hidden || event.altKey || event.shiftKey) return;
      if ((event.metaKey || event.ctrlKey) && event.code === 'KeyZ') {
        event.preventDefault();
        if (!this.active && !ui.undo.disabled) ui.undo.click();
      }
    });
    window.addEventListener('beforeunload', event => {
      if (this.unsaved && !this.closing) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
    ui.copy.onclick = async () => {
      const returnFocus = document.activeElement;
      this.copying = true;
      this.refresh();
      try {
        await this.copyImage(this.png());
        ui.status.className = '';
        ui.status.textContent = '클립보드에 이미지를 복사했습니다.';
      } catch {
        ui.status.className = 'error';
        ui.status.textContent = '이미지를 복사하지 못했습니다. 창을 활성화한 뒤 다시 시도하세요.';
      } finally {
        this.copying = false;
        this.refresh();
        if (document.activeElement === document.body) {
          const control = returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : ui.copy;
          control.focus({ preventScroll: true });
        }
      }
    };
    ui.save.onclick = async () => {
      const lastStroke = this.strokes.at(-1);
      this.saving = true;
      this.refresh();
      try {
        const id = crypto.randomUUID();
        await this.saveImage(await this.png(), id);
        this.savedId = id;
        this.savedStroke = lastStroke;
        if (!embedded) history.replaceState(null, '', 'studio.html?saved=' + encodeURIComponent(id));
        ui.status.className = '';
        ui.status.textContent = '라이브러리에 저장했습니다.';
      } catch {
        ui.status.className = 'error';
        ui.status.textContent = '저장하지 못했습니다. 이 기기의 남은 저장 공간을 확인하고 다시 시도하세요.';
      } finally {
        this.saving = false;
        this.refresh();
      }
    };
    ui.delete.onclick = () => {
      ui['delete-dialog'].returnValue = '';
      ui['delete-dialog'].showModal();
    };
    ui['delete-dialog'].onclose = async () => {
      if (ui['delete-dialog'].returnValue !== 'delete') return;
      try {
        const db = await libraryDatabase;
        await new Promise((resolve, reject) => {
          const tx = db.transaction('captures', 'readwrite');
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          tx.objectStore('captures').delete(this.savedId);
        });
        this.savedStroke = this.strokes.at(-1);
        location.replace('studio.html?view=library');
      } catch {
        ui.status.className = 'error';
        ui.status.textContent = '삭제하지 못했습니다. 다시 시도하세요.';
      }
    };
  }

  async copyImage(image) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    } catch (error) {
      if (!embedded) throw error;
      ui.status.textContent = '딸깍 팝업에서 복사 중입니다. 확인 버튼이 표시되면 눌러 주세요.';
      const blob = await image;
      const db = await (await import('./drafts.js')).draftDatabase;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('captures', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        tx.objectStore('captures').put(blob, 'clipboard:' + draftId);
      });
      const result = await chrome.runtime.sendMessage({ type: 'copy-editor-image', id: draftId, key });
      if (!result?.ok) throw new Error('PNG 복사 실패');
    }
  }

  async saveImage(blob, id) {
    const db = await libraryDatabase;
    const { title, url } = this.record;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('captures', 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      tx.objectStore('captures').put({ id, blob, title, url, createdAt: Date.now() });
    });
  }

  get unsaved() {
    return this.active || (this.strokes.at(-1) !== this.savedStroke && (this.strokes.length || this.savedId));
  }

  paint() {
    cancelAnimationFrame(this.frame);
    this.frame = null;
    const ctx = this.context;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.bitmap, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const visible = this.active ? [...this.strokes, this.active] : this.strokes;
    visible.forEach(({ tool, color, width, start, end, path }) => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      if (tool === 'rectangle') {
        ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
      } else {
        ctx.beginPath();
        ctx.arc(start.x, start.y, width / 2, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke(path);
      }
    });
  }

  png() {
    this.paint();
    return new Promise((resolve, reject) => {
      this.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 변환 실패')), 'image/png');
    });
  }

  refresh() {
    const saved = this.savedStroke === this.strokes.at(-1);
    ui.save.disabled = this.saving || saved;
    ui.save.textContent = this.saving ? '저장 중…' : saved ? '저장됨' : this.savedId ? '편집본 별도 저장' : '라이브러리에 저장';
    ui.undo.disabled = this.strokes.length === 0;
    ui.delete.hidden = embedded || !this.savedId;
    ui.copy.disabled = Boolean(this.copying);
    ui.copy.textContent = this.copying ? '복사 중…' : '이미지 복사';
    ui.close.disabled = Boolean(this.copying || this.saving);
    ui.delete.disabled = this.saving;
    ui['capture-title'].textContent = this.savedId ? '저장한 캡처' : '캡처 미리보기';
    document.title = ui['capture-title'].textContent + ' · 딸깍';
  }
}

try {
  if (embedded) {
    if (location.protocol !== 'chrome-extension:' || globalThis.origin !== location.origin ||
        !draftId || !key || location.search) throw new Error('unauthorized');
    const authorization = await chrome.runtime.sendMessage({ type: 'open-capture-editor', id: draftId, key });
    if (!authorization?.ok) throw new Error('unauthorized');
  } else {
    await import('./toast.js');
  }
  await import('./shortcuts.js');
  ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
  const library = indexedDB.open('ddalkak-library', 1);
  library.onupgradeneeded = () => library.result.createObjectStore('captures', { keyPath: 'id' });
  libraryDatabase = new Promise((resolve, reject) => {
    library.onsuccess = () => resolve(library.result);
    library.onerror = () => reject(library.error);
  });
  // Opening a draft still allows copying when the persistent library is unavailable.
  libraryDatabase.catch(() => {});
  let capture, menuBusy = false, closing = false;
  if (embedded) {
    document.body.classList.add('embedded', 'quick-mode');
    ui.close.hidden = false;
    ui.close.onclick = async () => {
      const discard = ui['discard-dialog'];
      if (closing || menuBusy || ui['delete-dialog'].open || discard.open || capture?.saving || capture?.copying) return;
      if (capture?.unsaved && discard.returnValue !== 'discard') {
        discard.showModal();
        return;
      }
      discard.returnValue = '';
      closing = true;
      if (capture) capture.closing = true;
      try {
        const response = await chrome.runtime.sendMessage({ type: 'close-capture-editor', id: draftId, key });
        if (!response?.ok) throw new Error('close');
      } catch {
        closing = false;
        if (capture) capture.closing = false;
        ui.status.className = 'error';
        ui.status.textContent = '편집기를 닫지 못했습니다. 다시 시도해 주세요.';
      }
    };
    ui['discard-dialog'].onclose = () => {
      if (ui['discard-dialog'].returnValue === 'discard') ui.close.click();
    };
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || ui['discard-dialog'].open || ui['delete-dialog'].open) return;
      event.preventDefault();
      event.stopPropagation();
      ui.close.click();
    });
    chrome.runtime.onMessage.addListener((message, sender, reply) => {
      if (sender.id !== chrome.runtime.id || message?.type !== 'request-editor-close' ||
          message.id !== draftId || message.key !== key) return;
      ui.close.click();
      reply({ ok: true });
    });
  }
  document.body.hidden = false;
  if (savedId || draftId) {
    const db = savedId ? await libraryDatabase : await (await import('./drafts.js')).draftDatabase;
    const record = await new Promise((resolve, reject) => {
      const request = db.transaction('captures').objectStore('captures').get(savedId || draftId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!record) throw new Error('missing');
    capture = new CaptureResult(record);
    if (embedded) {
      const menu = ui['quick-actions'];
      const buttons = [...menu.querySelectorAll('button')];
      menu.hidden = false;
      buttons[0].focus({ preventScroll: true });
      menu.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const index = buttons.indexOf(document.activeElement);
        if (index < 0) return;
        const next = { ArrowLeft: index + buttons.length - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        buttons[next % buttons.length].focus();
      };
      menu.onclick = async event => {
        const button = event.target.closest('button');
        if (!button || closing || menuBusy) return;
        const action = button.dataset.action;
        menuBusy = true;
        menu.setAttribute('aria-busy', 'true');
        buttons.forEach(item => { item.disabled = true; });
        try {
          if (action === 'edit') {
            const bitmap = await createImageBitmap(record.blob);
            try {
              const response = await chrome.runtime.sendMessage({ type: 'edit-selected-capture', id: draftId, key });
              if (!response?.ok) throw new Error('편집 전환 실패');
            } catch (error) {
              bitmap.close();
              throw error;
            }
            capture.openEditor(bitmap);
            menu.hidden = true;
            document.body.classList.remove('quick-mode');
            ui.edit.click();
          } else {
            if (action === 'copy') await capture.copyImage(record.blob);
            if (action === 'save' && !capture.savedId) {
              await capture.saveImage(record.blob, draftId);
              capture.savedId = draftId;
              capture.savedStroke = undefined;
            }
            const response = await chrome.runtime.sendMessage({ type: 'finish-capture-action', action, id: draftId, key });
            if (!response?.ok) throw new Error('캡처 작업 완료 실패');
            closing = true;
          }
        } catch {
          await chrome.runtime.sendMessage({ type: 'capture-action-error', action, id: draftId, key }).catch(() => {});
        } finally {
          menuBusy = false;
          menu.removeAttribute('aria-busy');
          buttons.forEach(item => { item.disabled = closing; });
          if (!closing && !menu.hidden && document.activeElement === document.body) button.focus({ preventScroll: true });
        }
      };
    } else {
      capture.openEditor(await createImageBitmap(record.blob));
    }
  } else {
    const db = await libraryDatabase;
    const records = await new Promise((resolve, reject) => {
      const request = db.transaction('captures').objectStore('captures').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    ui.library.hidden = false;
    document.querySelector('.nav').setAttribute('aria-current', 'page');
    ui.count.textContent = '이 기기에 저장한 캡처 ' + records.length + '개';
    ui.empty.hidden = records.length !== 0;
    const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
    records.sort((a, b) => b.createdAt - a.createdAt).forEach(record => {
      const card = ui.card.content.firstElementChild.cloneNode(true);
      card.href = 'studio.html?saved=' + encodeURIComponent(record.id);
      card.querySelector('img').src = URL.createObjectURL(record.blob);
      card.querySelector('strong').textContent = record.title || record.url || '저장한 캡처';
      card.querySelector('small').textContent = dateFormat.format(record.createdAt);
      ui.cards.append(card);
    });
    window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) location.reload(); });
  }
  ui.status.textContent = '';
} catch (error) {
  if (ui && embedded && document.body.classList.contains('quick-mode')) {
    await chrome.runtime.sendMessage({ type: 'capture-action-error', action: 'edit', id: draftId, key }).catch(() => {});
    ui.close.click();
  } else if (ui) {
    document.body.hidden = false;
    if (embedded) document.querySelector('.workbench').hidden = true;
    ui.status.classList.add('error');
    ui.status.textContent = error.message === 'missing'
      ? '캡처를 찾을 수 없습니다. 원래 페이지에서 다시 캡처해 주세요.'
      : '캡처 데이터를 불러오지 못했습니다. 페이지를 다시 열어 주세요.';
  }
}
