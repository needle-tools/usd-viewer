import {expect, test} from './test';
import {openSamples, selectExampleFolder, stageReady} from './workbench-menus';

test('the OpenExec gallery opens a rig whose hand moves when the timeline is scrubbed', async ({app}) => {
  const {page, errors} = await app('viewer=three&workspace=studio&render=basic');
  await openSamples(page);
  await selectExampleFolder(page, 'needle');
  await page.locator('[data-sample-group="needle:OpenExec"]').click();
  const card = page.locator('.gallery-card[data-name="Tide Dial"]');
  await card.scrollIntoViewIfNeeded();
  await expect.poll(() => card.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await card.click();
  await stageReady(page);
  const positions = await page.evaluate(async () => {
    const viewer = window as any;
    viewer.usdHydra.setPlaying(false);
    const positions = [];
    for (const frame of [12, 36]) {
      await viewer.usdHydra.setTime(frame);
      const hand = viewer.usdRoot.getObjectByName('Needle');
      positions.push(hand.getWorldPosition(hand.position.clone()).x);
    }
    return positions;
  });
  expect(positions[0]).toBeCloseTo(-.607);
  expect(positions[1]).toBeCloseTo(.607);
  expect(errors).toEqual([]);
});

test('the Beacon console lights the lens as the timeline advances', async ({page}) => {
  await page.goto('/?viewer=three&render=basic&file=/test-fixtures/coverage/openexec/beacon.usda');
  await stageReady(page);
  const stateAt = (frame: number) => page.evaluate(async frame => {
    const viewer = window as any;
    viewer.usdHydra.setPlaying(false);
    await viewer.usdHydra.setTime(frame);
    const light = viewer.usdRoot.getObjectByName('Beacon');
    return {power: light.intensity, color: light.color.toArray()};
  }, frame);
  const dim = await stateAt(0);
  const bright = await stateAt(24);
  expect(bright.power / dim.power).toBeCloseTo(120);
  expect(dim.color[0]).toBeCloseTo(1);
  expect(bright.color[2]).toBeCloseTo(1);
  expect(await stateAt(48)).toEqual(dim);
});

for (const profile of ['auto', 'asyncify']) {
  test(`the Balance Scale tilts and rewinds with the ${profile} runtime`, async ({page}) => {
    let releaseRuntime: (() => void) | undefined;
    if (profile === 'asyncify') {
      const runtimeGate = new Promise<void>(resolve => { releaseRuntime = resolve; });
      await page.route('**/emHdBindings.wasm*', async route => {
        await runtimeGate;
        await route.continue();
      });
      await page.addInitScript(() => Object.defineProperty(WebAssembly, 'Suspending', {value: undefined}));
    }
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/?viewer=three&workspace=studio&render=basic');
    await openSamples(page);
    await selectExampleFolder(page, 'needle');
    await page.locator('[data-sample-group="needle:OpenExec"]').click();
    const card = page.locator('.gallery-card[data-name="Balance Scale"]');
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => card.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await card.click();
    releaseRuntime?.();
    await stageReady(page);
    if (profile === 'asyncify') {
      expect(await page.evaluate(() => performance.getEntriesByType('resource')
        .some(entry => new URL(entry.name).pathname.endsWith('/emHdBindings.js')))).toBe(true);
    }
    const heights = await page.evaluate(async () => {
      const viewer = window as any;
      viewer.usdHydra.setPlaying(false);
      const weight = viewer.usdRoot.getObjectByName('RightWeight');
      const heights = [];
      for (const frame of [0, 24, 72, 0]) {
        await viewer.usdHydra.setTime(frame);
        heights.push(weight.getWorldPosition(weight.position.clone()).y);
      }
      return heights;
    });
    expect(heights[0]).toBeCloseTo(0.97);
    expect(heights[1]).toBeCloseTo(0.62435);
    expect(heights[2]).toBeCloseTo(1.13790);
    expect(heights[3]).toBeCloseTo(heights[0]);
    expect(errors).toEqual([]);
  });
}
