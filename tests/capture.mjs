import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  viewport: null,
  args: ['--enable-unsafe-extension-debugging', '--force-device-scale-factor=2', '--window-size=1000,800'],
  ignoreDefaultArgs: ['--disable-extensions'],
});
try {
  context.setDefaultTimeout(8000);
  const browser = await context.browser().newBrowserCDPSession();
  const { id } = await browser.send('Extensions.loadUnpacked', {
    path: fileURLToPath(new URL('../extension', import.meta.url)),
  });
  const source = context.pages()[0];
  const url = 'http://127.0.0.1/capture-test';
  await source.route(url, route => route.fulfill({
    contentType: 'text/html',
    headers: { 'Permissions-Policy': 'clipboard-write=()' },
    body: `<!doctype html><meta charset="utf-8"><title>캡처 테스트</title>
      <style>
        body { margin: 0; height: 2000px; background: #122237; }
        button { position: absolute; left: 80px; top: 640px; width: 160px; height: 96px;
          border: 0; padding: 0; border-radius: 0; background: linear-gradient(to right, #14523f 50%, #eeb244 50%); }
        button:focus { outline: none; }
      </style>
      <button aria-label="캡처 대상" onclick="document.title='페이지 클릭 발생'"></button>`,
  }));
  await source.goto(url);
  assert.equal(await source.evaluate(() => document.featurePolicy.allowsFeature('clipboard-write')), false);
  const animationSession = await context.newCDPSession(source);
  await animationSession.send('Animation.enable');
  const motions = [];
  animationSession.on('Animation.animationStarted', ({ animation }) => motions.push(animation.name));
  await source.evaluate(() => scrollTo(0, 500));
  assert.equal(await source.evaluate(() => devicePixelRatio), 2);
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const sourceTab = targetInfos.find(tab => tab.url === url);
  assert.ok(sourceTab);
  const popupURL = 'chrome-extension://' + id + '/popup.html';
  const picker = source.locator('[data-ddalkak-picker]');
  const menu = source.locator('[data-ddalkak-menu]');
  const modal = source.locator('[data-ddalkak-editor]');
  const subject = source.getByRole('button', { name: '캡처 대상' });
  await context.grantPermissions(['clipboard-read'], { origin: new URL(url).origin });
  await source.evaluate(() => {
    window.editorAppeared = false;
    new MutationObserver(records => {
      if (records.some(record => record.attributeName === 'data-ddalkak-editor' ||
          [...record.addedNodes].some(node => node.nodeType === 1 && node.hasAttribute('data-ddalkak-editor')))) {
        window.editorAppeared = true;
      }
    }).observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['data-ddalkak-editor'],
    });
  });
  const steps = ['cancel', 'menu-escape', 'outside', 'copy', 'save', 'discard', 'zoom'];
  let edited;
  let savedOriginal;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    await source.bringToFront();
    // captureVisibleTab permits two captures per second.
    if (i > 1) await delay(550);
    await source.evaluate(() => { window.editorAppeared = false; });
    if (step === 'zoom') {
      const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.tabs.setZoom(tab.id, 1.5);
      });
      await source.waitForFunction(() => devicePixelRatio === 3);
    }
    await subject.focus();
    await browser.send('Extensions.triggerAction', { id, targetId: sourceTab.targetId });
    // The toolbar popup is a DevTools target outside Playwright's tab list.
    let popup;
    const deadline = Date.now() + 6000;
    while (!popup && Date.now() < deadline) {
      popup = (await browser.send('Target.getTargets')).targetInfos.find(target => target.url === popupURL);
      if (!popup) await delay(20);
    }
    assert.ok(popup, 'Chrome did not open the extension popup');
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: popup.targetId });
    await browser.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
        expression: `import(chrome.runtime.getURL('popup.js')).then(() => document.querySelector('[data-command="capture"]').click())`,
        userGesture: true,
      } }),
    });
    await picker.waitFor({ state: 'attached' });
    if (step === 'cancel') {
      await source.emulateMedia({ reducedMotion: 'reduce' });
      await source.mouse.move(30, 50);
      await source.mouse.move(110, 165);
      await source.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.deepEqual(motions, []);
      await source.keyboard.press('Escape');
      await picker.waitFor({ state: 'detached' });
      await source.emulateMedia({ reducedMotion: 'no-preference' });
      assert.equal(context.pages().length, 1);
      continue;
    }

    const opening = source.waitForEvent('framenavigated', {
      predicate: frame => frame.url().startsWith('chrome-extension://' + id + '/studio.html#capture='),
    });
    if (step === 'zoom') {
      await source.keyboard.press('Enter');
    } else if (step === 'copy') {
      await source.mouse.move(30, 50);
      await source.evaluate(() => new Promise(requestAnimationFrame));
      const began = once(animationSession, 'Animation.animationStarted', { signal: AbortSignal.timeout(3000) });
      await source.mouse.move(110, 165);
      const [{ animation }] = await began;
      assert.equal(animation.type, 'CSSTransition');
      assert.ok(['left', 'top', 'width', 'height'].includes(animation.name));
      await source.mouse.click(110, 165);
    } else if (step === 'save') {
      await source.mouse.move(210, 230);
      await source.mouse.down();
      await source.mouse.move(50, 160, { steps: 6 });
      await source.mouse.up();
    } else {
      await source.mouse.click(110, 165);
    }
    const studio = await opening;
    await menu.waitFor({ state: 'attached' });
    await picker.waitFor({ state: 'detached' });
    assert.ok(new URLSearchParams(new URL(studio.url()).hash.slice(1)).get('key'));
    assert.equal(studio.parentFrame(), source.mainFrame());
    await studio.getByRole('button', { name: '복사', exact: true }).waitFor();
    assert.deepEqual((await studio.getByRole('button').allTextContents()).map(text => text.trim()), ['복사', '저장', '편집']);
    assert.equal(await menu.evaluate(host => host.shadowRoot), null);
    assert.equal(await modal.count(), 0);
    assert.equal(await studio.locator('canvas').count(), 0);
    assert.equal(source.url(), url);
    assert.equal(context.pages().length, 1);

    const worker = context.serviceWorkers()[0];
    const isModal = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
        const host = document.querySelector('[data-ddalkak-menu]');
        return Boolean(chrome.dom.openOrClosedShadowRoot(host).querySelector(':modal'));
      } });
      return frame.result;
    });
    assert.equal(isModal, false);
    const tree = await animationSession.send('Accessibility.getFullAXTree');
    assert.equal(tree.nodes.some(node => !node.ignored && node.role?.value === 'dialog'), false);
    assert.equal(await source.title(), '캡처 테스트');

    if (step === 'menu-escape' || step === 'outside') {
      if (step === 'menu-escape') {
        assert.equal(await studio.locator(':focus').textContent(), '복사');
        await source.keyboard.press('ArrowRight');
        assert.equal(await studio.locator(':focus').textContent(), '저장');
        await source.keyboard.press('ArrowRight');
        assert.equal(await studio.locator(':focus').textContent(), '편집');
        await source.keyboard.press('ArrowLeft');
        assert.equal(await studio.locator(':focus').textContent(), '저장');
        await source.keyboard.press('Escape');
      } else {
        await source.mouse.click(4, 4);
      }
      await menu.waitFor({ state: 'detached' });
      assert.equal(await source.evaluate(() => window.editorAppeared), false);
      continue;
    }

    const expected = await source.evaluate(({ scale, region }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 160 * scale;
      canvas.height = (region ? 70 : 96) * scale;
      const ctx = canvas.getContext('2d');
      const offset = (region ? 30 : 0) * scale;
      ctx.fillStyle = '#122237';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#14523f';
      ctx.fillRect(offset, 0, 80 * scale, canvas.height);
      ctx.fillStyle = '#eeb244';
      ctx.fillRect(offset + 80 * scale, 0, 80 * scale, canvas.height);
      return canvas.toDataURL();
    }, { scale: step === 'zoom' ? 3 : 2, region: step === 'save' });

    if (step === 'copy' || step === 'save') {
      const action = step === 'copy' ? '복사' : '저장';
      await studio.getByRole('button', { name: action, exact: true }).click();
      await menu.waitFor({ state: 'detached' });
      assert.equal(await source.evaluate(() => window.editorAppeared), false, action + ' 선택 중 편집기가 열렸습니다.');
      assert.equal(context.pages().length, 1);
      const toast = step === 'copy' ? '클립보드에 이미지를 복사했습니다.' : '라이브러리에 저장했습니다.';
      await source.locator('[data-ddalkak-toast]').waitFor({ state: 'attached' });
      const expires = Date.now() + 4000;
      let announced = false;
      while (!announced && Date.now() < expires) {
        const { nodes } = await animationSession.send('Accessibility.getFullAXTree');
        announced = nodes.some(node => node.name?.value === toast);
        if (!announced) await delay(25);
      }
      assert.ok(announced, toast);
      if (step === 'save') {
        savedOriginal = expected;
        continue;
      }
    } else {
      const menuDocument = await studio.evaluateHandle(() => document);
      await studio.getByRole('button', { name: '편집', exact: true }).click();
      await modal.waitFor({ state: 'attached' });
      await menu.waitFor({ state: 'detached' });
      assert.equal(await menuDocument.evaluate(initial => initial === document), true);
      assert.equal(await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () =>
          Boolean(chrome.dom.openOrClosedShadowRoot(document.querySelector('[data-ddalkak-editor]')).querySelector(':modal')),
        });
        return frame.result;
      }), true);
      const canvas = studio.locator('canvas');
      await studio.getByRole('button', { name: '펜', exact: true }).waitFor();
      assert.equal(await studio.getByRole('button', { name: '펜', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await canvas.evaluate(node => node.toDataURL()), expected);
      const editingTree = await animationSession.send('Accessibility.getFullAXTree');
      assert.ok(editingTree.nodes.some(node => !node.ignored && node.role?.value === 'dialog'));
      if (step === 'discard') {
        await canvas.click();
        await source.keyboard.press('Escape');
        await studio.getByRole('dialog').getByRole('button', { name: '버리고 닫기' }).click();
        await modal.waitFor({ state: 'detached' });
        assert.equal(await subject.evaluate(button => document.activeElement === button), true);
        continue;
      }
      const original = await canvas.evaluate(node => node.toDataURL());
      await canvas.click();
      await studio.waitForFunction(png => document.querySelector('canvas').toDataURL() !== png, original);
      await studio.getByRole('button', { name: '실행 취소' }).click();
      assert.equal(await canvas.evaluate(node => node.toDataURL()), original);
      await studio.getByRole('button', { name: '사각형' }).click();
      const bounds = await canvas.boundingBox();
      await source.mouse.move(bounds.x + 8, bounds.y + 8);
      await source.mouse.down();
      await source.mouse.move(bounds.x + bounds.width - 8, bounds.y + bounds.height - 8, { steps: 4 });
      await source.mouse.up();
      await studio.waitForFunction(png => document.querySelector('canvas').toDataURL() !== png, original);
      edited = await canvas.evaluate(node => node.toDataURL());

      await studio.getByRole('button', { name: '닫기', exact: true }).click();
      await studio.getByRole('dialog').getByRole('button', { name: '계속 편집' }).click();
      assert.equal(await canvas.evaluate(node => node.toDataURL()), edited);
      await studio.getByRole('button', { name: '이미지 복사' }).click();
      await studio.getByRole('status').filter({ hasText: '클립보드에 이미지를 복사했습니다' }).waitFor();
      await studio.getByRole('button', { name: '라이브러리에 저장' }).click();
      await studio.getByRole('status').filter({ hasText: '라이브러리에 저장했습니다' }).waitFor();
      await studio.getByRole('button', { name: '닫기', exact: true }).click();
      await modal.waitFor({ state: 'detached' });
      assert.equal(await subject.evaluate(button => document.activeElement === button), true);
      assert.equal(context.pages().length, 1);
    }

    const copied = await source.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const item = items.find(entry => entry.types.includes('image/png'));
      if (!item) throw new Error('PNG 형식이 없습니다. 실제 클립보드 형식 ' + JSON.stringify(items.map(entry => entry.types)));
      const png = await createImageBitmap(await item.getType('image/png'));
      const image = document.createElement('canvas');
      image.width = png.width;
      image.height = png.height;
      image.getContext('2d').drawImage(png, 0, 0);
      png.close();
      return image.toDataURL();
    });
    assert.equal(copied, step === 'copy' ? expected : edited);
  }
  const library = await context.newPage();
  await library.goto('chrome-extension://' + id + '/studio.html?view=library');
  const savedImage = library.locator('canvas');
  const cards = library.getByRole('link', { name: /캡처 테스트/ });
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2, '빠른 저장 원본과 저장한 편집본만 있어야 합니다.');
  await cards.first().click();
  await savedImage.waitFor();
  assert.equal(await savedImage.evaluate(node => node.toDataURL()), edited);
  await source.route('http://localhost/unrelated', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><meta charset="utf-8"><iframe title="외부 삽입" src="' + library.url() + '"></iframe>',
  }));
  await source.goto('http://localhost/unrelated');
  const external = source.frameLocator('iframe[title="외부 삽입"]');
  await external.locator('body').waitFor({ state: 'attached' });
  assert.equal(await external.locator('canvas').isVisible(), false);
  assert.equal(await external.locator('#library').isVisible(), false);
  assert.equal(await external.locator('#cards a').count(), 0);
  await library.getByRole('button', { name: '라이브러리에서 삭제' }).click();
  await library.getByRole('button', { name: '취소', exact: true }).click();
  await library.reload();
  await savedImage.waitFor();
  assert.equal(await savedImage.evaluate(node => node.toDataURL()), edited);
  await library.getByRole('button', { name: '라이브러리에서 삭제' }).click();
  await library.getByRole('dialog').getByRole('button', { name: '삭제', exact: true }).click();
  await cards.waitFor();
  assert.equal(await cards.count(), 1);
  await cards.click();
  await savedImage.waitFor();
  assert.equal(await savedImage.evaluate(node => node.toDataURL()), savedOriginal);
  await library.getByRole('button', { name: '라이브러리에서 삭제' }).click();
  await library.getByRole('dialog').getByRole('button', { name: '삭제', exact: true }).click();
  await library.getByRole('heading', { name: '아직 저장한 캡처가 없습니다' }).waitFor();
  console.log('PASS three-action menu, direct copy/save, Escape/outside cancellation, same-document modal editing, focus, PNG pixels, 150% zoom, clipboard policy and library');
} finally {
  await context.close();
}
