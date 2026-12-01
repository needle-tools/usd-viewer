import {test, expect} from './test';
import {strToU8, zipSync} from 'three/addons/libs/fflate.module.js';
import {stageReady} from './workbench-menus';

// Files dropped onto the docked viewport load. Dock panels prevent the default
// of every drop, which once made the viewer ignore them.
for (const viewer of ['three', 'needle']) test(`${viewer}: a USDZ dropped onto the viewport loads`, async ({page}) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`/?viewer=${viewer}`);
  await page.waitForFunction(() => (window as any).__usdViewerRuntimeReady === true);
  await page.evaluate(async () => {
    const blob = await (await fetch('/test-fixtures/usdz-nested-material.usdz')).blob();
    const data = new DataTransfer(); data.items.add(new File([blob], 'usdz-nested-material.usdz', {type: 'model/vnd.usdz+zip'}));
    const box = document.querySelector('#usd-viewport')!.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2, target = document.elementFromPoint(x, y)!;
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y}));
  });
  await page.waitForFunction(() => (window as any).__usdViewerLoaded?.generation >= 1);
  expect(errors).toEqual([]);
});

const archive = zipSync({
  'Bundle/scene.usd': strToU8('#usda 1.0\n(subLayers = [@payloads/body.usda@])\ndef Xform "EntryPoint" {}\n'),
  'Bundle/payloads/body.usda': strToU8('#usda 1.0\ndef Cube "Body" {}\n'),
  '__MACOSX/._scene.usd': strToU8('metadata'),
}, {level: 6});

for (const viewer of ['three', 'needle']) test(`${viewer}: a ZIP drop opens the entry point with its relative layers`, async ({page}) => {
  await page.goto(`/?viewer=${viewer}&render=basic`);
  await page.waitForFunction(() => (window as any).__usdViewerRuntimeReady === true);
  await page.evaluate(bytes => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'scene.zip', {type: 'application/zip'}));
    document.querySelector('#usd-viewport')!.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: data,
    }));
  }, [...archive]);
  await stageReady(page);
  expect(await page.evaluate(() => (window as any).usdHydra.readStage(stage => {
    const entry = stage.GetPrimAtPath('/EntryPoint'), body = stage.GetPrimAtPath('/Body');
    try { return {entry: entry.IsValid(), body: body.IsValid()}; }
    finally { entry.delete(); body.delete(); }
  }))).toEqual({entry: true, body: true});
  expect(await page.evaluate(() => history.state.usdLocalRoot)).toBe('Bundle/scene.usd');
});

test('opening a ZIP without a scene shows an error and keeps the open stage', async ({page}) => {
  await page.goto('/?viewer=three&render=basic');
  await page.waitForFunction(() => (window as any).__usdViewerRuntimeReady === true);
  const input = page.locator('input[type=file]');
  await expect(input).toHaveAttribute('accept', /\.zip/);
  await input.setInputFiles({name: 'scene.zip', mimeType: 'application/zip', buffer: Buffer.from(archive)});
  await stageReady(page);
  const project = await page.evaluate(() => history.state.usdLocalProject);
  await input.setInputFiles({
    name: 'font.zip', mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({'font.ttf': strToU8('font')})),
  });
  await expect(page.locator('#load-error')).toContainText('The ZIP contains no supported scene files.');
  await expect(page.locator('#load-error')).toBeVisible();
  expect(await page.evaluate(() => history.state.usdLocalProject)).toBe(project);
  expect(await page.evaluate(() => !!(window as any).usdHydra)).toBe(true);
});
