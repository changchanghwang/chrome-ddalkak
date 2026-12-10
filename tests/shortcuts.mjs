import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';

test('macOS 세로 탭에서 주소 복사, 탭 순환, 방문 기록을 유지한 복제', {
  skip: process.platform !== 'darwin' && 'macOS 단축키를 검증합니다.',
  timeout: 45_000,
}, async t => {
  // Headless Chrome uses its own in-memory clipboard and temporary profile.
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.CHROME_PATH || chromium.executablePath(),
    headless: true,
    args: ['--enable-unsafe-extension-debugging'],
    ignoreDefaultArgs: ['--disable-extensions'],
  });
  try {
    const browser = await context.browser().newBrowserCDPSession();
    const first = context.pages()[0];
    context.setDefaultTimeout(6000);
    await first.goto('chrome://settings/appearance');
    await first.evaluate(() => chrome.settingsPrivate.setPref('vertical_tabs.enabled', true));
    assert.equal(await first.evaluate(async () =>
      (await chrome.settingsPrivate.getPref('vertical_tabs.enabled')).value), true);

    const firstUrl = 'http://localhost/article?q=1#art';
    const secondUrl = 'http://localhost/second';
    await context.route(/^http:\/\/(localhost|127\.0\.0\.1)\//, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: route.request().url().includes('/article')
        ? '<button>본문</button><iframe src="http://127.0.0.1/frame"></iframe>'
        : '<button>포커스</button>',
    }));
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost' });
    await first.goto('http://localhost/history');
    await first.goto(firstUrl);
    const second = await context.newPage();
    await second.goto(secondUrl);

    const frameButton = first.frameLocator('iframe').getByRole('button');
    const pageBeforeInstall = await first.evaluate(() => performance.timeOrigin);
    const frameBeforeInstall = await frameButton.evaluate(() => performance.timeOrigin);
    await browser.send('Extensions.loadUnpacked', {
      path: fileURLToPath(new URL('../extension', import.meta.url)),
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    assert.deepEqual(Object.fromEntries(commands.filter(({ name }) => name !== '_execute_action')
      .map(({ name, shortcut }) => [name, shortcut])), {
      capture: '⇧⌘2', 'copy-url': '⌃⇧C', 'previous-tab': '⌃⇧↑', 'next-tab': '⌃⇧↓', 'duplicate-tab': '',
    });

    const third = await context.newPage();
    await third.goto('http://localhost/third');
    await third.keyboard.press('Meta+Alt+ArrowDown');
    await first.waitForFunction(() => document.visibilityState === 'visible');
    await frameButton.click();
    await first.keyboard.press('Meta+Alt+KeyC');
    await first.waitForFunction(async () => await navigator.clipboard.readText() === location.href);
    const firstSession = await context.newCDPSession(first);
    await t.waitFor(async () => {
      const { nodes } = await firstSession.send('Accessibility.getFullAXTree');
      assert.ok(nodes.some(node => node.name?.value === '주소를 복사했습니다.'));
    }, { timeout: 6000 });
    assert.equal(await first.locator('[data-ddalkak-toast]').count(), 1);
    assert.equal(await first.frameLocator('iframe').locator('[data-ddalkak-toast]').count(), 0);
    assert.equal(await first.evaluate(() => performance.timeOrigin), pageBeforeInstall);
    assert.equal(await frameButton.evaluate(() => performance.timeOrigin), frameBeforeInstall);
    await first.keyboard.press('Meta+Alt+ArrowUp');
    await third.waitForFunction(() => document.visibilityState === 'visible');
    await third.keyboard.press('Meta+Alt+ArrowUp');
    await second.waitForFunction(() => document.visibilityState === 'visible');

    await second.keyboard.press('Meta+Alt+ArrowUp');
    await first.waitForFunction(() => document.visibilityState === 'visible');
    await first.getByRole('button', { name: '본문' }).click();
    await second.keyboard.press('Meta+KeyD'); // A background document cannot duplicate itself.
    const [duplicate] = await Promise.all([
      context.waitForEvent('page', { timeout: 6000 }),
      first.keyboard.press('Meta+KeyD'),
    ]);
    await duplicate.waitForURL(firstUrl);
    await duplicate.waitForFunction(() => document.visibilityState === 'visible');
    assert.equal(context.pages().length, 4);
    await duplicate.goBack();
    assert.equal(duplicate.url(), 'http://localhost/history');
    assert.equal(first.url(), firstUrl);
    assert.equal(second.url(), secondUrl);

    await duplicate.close();
    await first.bringToFront();
    const groupId = await worker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
      await chrome.tabGroups.update(groupId, { collapsed: true });
      return groupId;
    }, secondUrl);
    await first.keyboard.press('Meta+Alt+ArrowDown');
    await third.waitForFunction(() => document.visibilityState === 'visible');
    assert.equal(await worker.evaluate(async id => (await chrome.tabGroups.get(id)).collapsed, groupId), true);
  } finally {
    await context.close();
  }
});
