import type {Page} from '@playwright/test';
import {test, expect} from './test';
import {openSamples, selectExampleFolder, stageReady} from './workbench-menus';

const path = '/test-fixtures/coverage/usd-lessons/';
const viewer = 'viewer=three&workspace=studio&render=basic';

function visiblePaths(page: Page) {
  return page.evaluate(() => {
    const paths: string[] = [];
    (window as any).usdRoot.traverseVisible((object: any) => {
      if (object.isMesh && object.userData.usdPath) paths.push(object.userData.usdPath);
    });
    return paths.sort();
  });
}

test('the layer-relative paths lesson opens from the gallery with both crate layers', async ({app}) => {
  const {page, errors} = await app(viewer);
  await openSamples(page);
  await selectExampleFolder(page, 'needle');
  await page.locator('[data-sample-group="needle:USD%20Concepts"]').click();
  const card = page.locator('.gallery-card[data-name="Where Do Relative Paths Start?"]');
  await card.scrollIntoViewIfNeeded();
  await expect.poll(() => card.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await card.click();
  await stageReady(page);
  expect(await visiblePaths(page)).toEqual(['/World/Amber/Tile', '/World/Teal/Tile']);
  const types = await page.evaluate(() => {
    const stage = (window as any).usdStage;
    return ['Amber','Teal'].map(name => {
      const prim = stage.GetPrimAtPath('/World/' + name + '/Tile');
      try { return prim.GetTypeName(); } finally { prim.delete(); }
    });
  });
  expect(types).toEqual(['Cube', 'Sphere']);
  expect(errors).toEqual([]);
});

test('the payload can be unloaded while the referenced canister remains visible', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(path + 'payload/reference-or-payload.usda');
  const toggle = page.getByRole('checkbox', {name: 'Load /World/Payload', exact: true}).first();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect.poll(() => visiblePaths(page)).toEqual(['/World/Dock', '/World/Referenced/Cap', '/World/Referenced/Tank']);
  await toggle.check();
  await expect.poll(() => visiblePaths(page)).toContain('/World/Payload/Tank');
});

test('showing the hidden lantern and activating the inactive lantern reveal different stage states', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(path + 'activation/activate-or-hide.usda');
  await page.getByRole('tab', {name: 'Stage Close Stage', exact: true}).click();
  const hidden = page.locator('[data-prim-path="/World/Hidden/Glass"]');
  const inactive = page.locator('[data-prim-path="/World/Inactive/Glass"]');
  await expect(hidden).toHaveCount(1);
  await expect(inactive).toHaveCount(0);
  const show = page.getByRole('button', {name: 'Show /World/Hidden', exact: true});
  await show.click();
  await expect.poll(() => visiblePaths(page)).toContain('/World/Hidden/Glass');
  await page.getByRole('button', {name: 'Activate /World/Inactive', exact: true}).click();
  await expect(inactive).toHaveCount(1);
  await expect.poll(() => visiblePaths(page)).toContain('/World/Inactive/Glass');
});

test('spline ease and animation blocks affect the poses shown while scrubbing', async ({app}) => {
  const {page, load} = await app(viewer);
  async function sample(frame: number, names: string[], axis: 'x' | 'y') {
    return page.evaluate(async ({frame, names, axis}) => {
      const w = window as any;
      w.usdHydra.setPlaying(false);
      await w.usdHydra.setTime(frame);
      w.usdRoot.updateMatrixWorld(true);
      return names.map(path => {
        let value: number | undefined;
        w.usdRoot.traverseVisible((object: any) => {
          if (object.isMesh && object.userData.usdPath === path) value = object.getWorldPosition(object.position.clone())[axis];
        });
        return value;
      });
    }, {frame, names, axis});
  }
  await load(path + 'splines.usda');
  const linearAndCurve = ['/World/LinearKeys', '/World/EaseCurve'];
  expect(await sample(1, linearAndCurve, 'x')).toEqual([-2, -2]);
  const [linear, curve] = await sample(7, linearAndCurve, 'x');
  expect(linear).toBeCloseTo(-1);
  expect(curve).toBeCloseTo(-1.375);
  expect(await sample(25, linearAndCurve, 'x')).toEqual([2, 2]);

  await load(path + 'value-blocks/value-blocks.usda');
  const markers = ['/World/Animated/Marker', '/World/Parked/Marker'];
  const [start, parked] = await sample(1, markers, 'y');
  const [raised, stillParked] = await sample(25, markers, 'y');
  expect(parked).toBeCloseTo(.72);
  expect(stillParked).toBe(parked);
  expect(raised! - start!).toBeCloseTo(1.18);
});

test('the point instancer skips the positions associated with the authored IDs', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(path + 'stable-ids.usda');
  async function positions(frame: number) {
    return page.evaluate(async frame => {
      const w = window as any;
      w.usdHydra.setPlaying(false);
      await w.usdHydra.setTime(frame);
      const x: number[] = [];
      w.usdRoot.traverseVisible((object: any) => {
        if (!object.isInstancedMesh) return;
        const matrix = object.matrix.clone();
        for (let i=0; i<object.count; i++) {
          object.getMatrixAt(i, matrix);
          x.push(Math.round(matrix.elements[12]*100)/100);
        }
      });
      return x.sort((a,b) => a-b);
    }, frame);
  }
  expect(await positions(1)).toEqual([-2.1, -.7, .7, 2.1]);
  expect(await positions(17)).toEqual([-2.1, .7, 2.1]);
  expect(await positions(33)).toEqual([-2.1, -.7, 2.1]);
  expect(await positions(49)).toEqual([-2.1, -.7, .7, 2.1]);
});

test('the clipping example changes visible depth without changing the camera pose', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(path + 'clipping-range.usda');
  const camera = page.locator('select[aria-label="Camera"]');
  await expect(camera).toHaveValue('/World/FullRange');
  const sample = () => page.evaluate(() => {
    const w = window as any;
    const camera = w.usdRenderCamera;
    return {
      position: camera.getWorldPosition(camera.position.clone()).toArray(),
      inside: ['Near', 'Middle', 'Far'].map(name => {
        const sphere = w.usdRoot.getObjectByName(name);
        const depth = -sphere.getWorldPosition(sphere.position.clone()).applyMatrix4(camera.matrixWorldInverse).z;
        return depth >= camera.near && depth <= camera.far;
      }),
      near: camera.near,
      far: camera.far,
    };
  });
  const full = await sample();
  expect(full.inside).toEqual([true, true, true]);
  await camera.evaluate((select: HTMLSelectElement) => {
    select.value = '/World/MiddleOnly';
    select.dispatchEvent(new Event('change'));
  });
  const short = await sample();
  expect(short.position).toEqual(full.position);
  expect([short.near, short.far]).toEqual([7, 9]);
  expect(short.inside).toEqual([false, true, false]);
});
