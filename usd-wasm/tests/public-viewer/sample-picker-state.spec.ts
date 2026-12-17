import {selectExampleFolder, openAppMenu, openSamples, stageReady} from './workbench-menus';
import { expect, test, type Page } from './test';
import {testAssetLibrary} from '../fixtures/test-asset-library.js';

async function openPicker(page: Page) {
  await openSamples(page);
  await expect(page.locator('.usd-examples-browser')).toHaveAttribute('data-visible','true');
  await expect(page.locator('#gallery-grid .gallery-card').first()).toBeVisible();
}

async function scrollPosition(page: Page) {
  return page.evaluate(() => ({
    grid: document.getElementById('gallery-grid')!.scrollTop,
    sidebar: document.querySelector('.usd-examples-folders')!.scrollTop,
  }));
}

test('picker preserves scroll on reopen and separately for each category', async ({ page }) => {
  await page.goto('/?viewer=three');
  await openPicker(page);
  await selectExampleFolder(page,'needle');
  await expect.poll(() => page.locator('#gallery-grid .gallery-card').count()).toBeGreaterThan(200);
  const cardCount = await page.locator('#gallery-grid .gallery-card').count();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.getElementById('gallery-grid')!.scrollTop = 900;
    document.querySelector('.usd-examples-folders')!.scrollTop = 250;
  });
  await page.waitForTimeout(180);
  const position = await scrollPosition(page);
  expect(position.grid).toBe(900); expect(position.sidebar).toBeGreaterThan(0);
  await page.getByRole('button',{name:'Close Examples',exact:true}).click();
  await expect(page.locator('.usd-examples-browser')).toHaveAttribute('data-visible','false');
  await openPicker(page);
  await expect.poll(() => scrollPosition(page)).toEqual(position);
  await page.locator('[data-sample-group="needle:Lights"]').click();
  const lights = testAssetLibrary.filter(asset => asset.group === 'Lights');
  await expect(page.locator('#gallery-grid .gallery-card')).toHaveCount(lights.length);
  await expect.poll(() => page.locator('#gallery-grid').evaluate(el => el.scrollTop)).toBe(0);
  await selectExampleFolder(page,'needle');
  await expect(page.locator('#gallery-grid .gallery-card')).toHaveCount(cardCount);
  await expect.poll(() => page.locator('#gallery-grid').evaluate(el => el.scrollTop)).toBe(position.grid);
});

test('selecting an already visible folder keeps the Examples tree in place', async ({page}) => {
  await page.goto('/?viewer=three&workspace=studio');
  await openPicker(page);
  await selectExampleFolder(page, 'needle');
  const tree = page.locator('.usd-examples-folders');
  const curves = tree.getByRole('button', {name:/^NURBS Curves/});
  const surfaces = tree.getByRole('button', {name:/^NURBS Surfaces/});
  await curves.evaluate(row => {
    const scroller = row.closest('.usd-examples-folders')!;
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * .4;
  });
  await surfaces.click();
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label', 'NURBS Surfaces examples');
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-busy', 'false');
  const firstScroll = await tree.evaluate(scroller => scroller.scrollTop);
  await curves.click();
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label', 'NURBS Curves examples');
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-busy', 'false');
  await tree.evaluate(scroller => {scroller.scrollTop += 32;});
  const before = await tree.evaluate(scroller => scroller.scrollTop);
  expect(before).toBeGreaterThan(firstScroll + 20);
  const treeBox = (await tree.boundingBox())!;
  const row = (await surfaces.boundingBox())!;
  expect(row.y).toBeGreaterThanOrEqual(treeBox.y);
  expect(row.y + row.height).toBeLessThanOrEqual(treeBox.y + treeBox.height);
  await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label', 'NURBS Surfaces examples');
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await tree.evaluate(scroller => scroller.scrollTop)).toBe(before);
  await page.reload();
  await openPicker(page);
  await expect(surfaces).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => tree.evaluate(scroller => scroller.scrollTop)).toBe(before);
});

test('picker restores its category, selected card and scroll after reload and renderer changes', async ({ page }) => {
  await page.goto('/?viewer=three');
  await openPicker(page);
  await selectExampleFolder(page,'needle');
  await page.locator('[data-sample-group="needle:Lights"]').click();
  const card = page.locator('.gallery-card[data-name="Shaped spotlight"]');
  await page.waitForTimeout(300);
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  const position = await scrollPosition(page);
  expect(position.grid).toBeGreaterThan(0);
  await card.click();
  await page.waitForFunction(() => !!(window as any).usdHydra);
  await page.reload();
  await openPicker(page);
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label','Lights examples');
  await expect(page.locator('[data-sample-group="needle:Lights"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.gallery-card.active')).toHaveAttribute('data-name', 'Shaped spotlight');
  await expect.poll(() => page.locator('#gallery-grid').evaluate(el => el.scrollTop)).toBe(position.grid);
  const url = new URL(page.url()); url.searchParams.set('viewer', 'needle');
  await page.goto(url.href);
  await openPicker(page);
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label','Lights examples');
  await expect(page.locator('.gallery-card.active')).toHaveAttribute('data-name', 'Shaped spotlight');
  await expect.poll(() => page.locator('#gallery-grid').evaluate(el => el.scrollTop)).toBe(position.grid);
});

for (const existing of [false, true]) {
  test(`opening ${existing ? 'another' : 'the first'} scene keeps the clicked example under the pointer`, async ({page}) => {
    const file = existing ? '&file=/test-fixtures/simready/bauhaus-mobile.usda' : '';
    await page.goto('/?viewer=three&workspace=studio&render=basic' + file);
    if (existing) await stageReady(page);
    await openPicker(page);
    await selectExampleFolder(page, 'needle');
    await page.locator('[data-sample-group="needle:SimReady"]').click();
    const card = page.locator('.gallery-card[data-name="Steam Engine"]');
    await card.scrollIntoViewIfNeeded();
    const box = (await card.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.evaluate(({x, y}) => {
      const grid = document.getElementById('gallery-grid')!;
      const card = grid.querySelector('[data-name="Steam Engine"]')!;
      const scroll = grid.scrollTop;
      const probe = {running:true, scroll, maxScrollChange:0, stayedUnderPointer:true};
      (window as any).galleryPosition = probe;
      function record() {
        probe.maxScrollChange = Math.max(probe.maxScrollChange, Math.abs(grid.scrollTop - scroll));
        probe.stayedUnderPointer &&= card.contains(document.elementFromPoint(x, y));
        if (probe.running) requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    }, {x,y});
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForURL(url => url.searchParams.get('file')?.endsWith('/steam-engine.usda') ?? false);
    await stageReady(page);
    await expect(card).toHaveClass(/\bactive\b/);
    // Include the interval in which the old delayed scroll restore could fire.
    await page.waitForTimeout(300);
    const result = await page.evaluate(() => {
      const probe = (window as any).galleryPosition;
      probe.running = false;
      return probe;
    });
    expect(result.scroll).toBeGreaterThan(0);
    expect(result.maxScrollChange).toBeLessThan(2);
    expect(result.stayedUnderPointer).toBe(true);
  });
}

for (const unavailable of [false, true]) {
  test(`picker remains usable with ${unavailable ? 'blocked' : 'invalid'} storage`, async ({ page }) => {
    await page.addInitScript(unavailable => {
      if (unavailable) {
        Storage.prototype.getItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
        Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
      } else localStorage.setItem('needle-usd-sample-picker-v1', '{invalid');
    }, unavailable);
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/?viewer=three');
    // Select the local library without waiting for the remote default library.
    await openSamples(page);
    await selectExampleFolder(page,'needle');
    await expect(page.locator('#gallery-grid .gallery-card').first()).toBeVisible();
    await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label','Needle USD Test Assets examples');
    expect(errors).toEqual([]);
  });
}
