import type {Page} from '@playwright/test';
import {test, expect} from './test';
import {openSamples, selectExampleFolder, stageReady} from './workbench-menus';

const viewer = 'viewer=three&workspace=studio&render=beauty';
const fixture = '/test-fixtures/coverage/gltf-composition/';

function visibleMeshes(page: Page) {
  return page.evaluate(async () => {
    const handle = (window as any).usdHydra;
    await handle.materialsReady();
    const meshes: Record<string, {color?: string; ktx2: boolean}> = {};
    handle.scene.traverseVisible((object: any) => {
      if (!object.isMesh || !object.userData.usdPath) return;
      const materials = [object.material].flat();
      meshes[object.userData.usdPath] = {
        color: materials[0]?.color?.getHexString(),
        ktx2: materials.some(material => material?.map?.userData.usdKtx2 === true),
      };
    });
    return meshes;
  });
}

test('Receiver Array opens from Examples and draws both Draco references alongside the beacon', async ({app}) => {
  const {page, errors} = await app(viewer);
  await openSamples(page);
  await selectExampleFolder(page, 'needle');
  await page.locator('[data-sample-group="needle:glTF%20Composition"]').click();
  await page.locator('.gallery-card[data-name="Receiver Array"]').click();
  await stageReady(page);
  expect(Object.keys(await visibleMeshes(page))).toEqual(expect.arrayContaining([
    '/World/WestReceiver/Antenna/Reflector/Mesh',
    '/World/EastReceiver/Antenna/Reflector/Mesh',
    '/World/Beacon/Cabinet/Body/Mesh',
  ]));
  expect(errors).toEqual([]);
});

test('the model variant replaces a glTF reference with the Draco GLB', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(fixture + 'variants.usda');
  const beacon = '/World/Selector/Module/Cabinet/Body/Mesh';
  const receiver = '/World/Selector/Module/Antenna/Reflector/Mesh';
  expect(await visibleMeshes(page)).toHaveProperty(beacon);
  const selection = page.getByRole('combobox', {name: '/World/Selector · model', exact: true});
  await expect(selection).toHaveValue('Beacon');
  await selection.selectOption('Receiver');
  await expect.poll(async () => Object.keys(await visibleMeshes(page))).toContain(receiver);
  expect(await visibleMeshes(page)).not.toHaveProperty(beacon);
});

test('the stronger USD layer changes one beacon and renders its compressed display', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(fixture + 'pair-layout.usda');
  const before = await visibleMeshes(page);
  await load(fixture + 'overrides.usda');
  const after = await visibleMeshes(page);

  const original = '/World/Original/Cabinet';
  const modified = '/World/Modified/Cabinet';
  const body = '/Body/Mesh';
  const lamp = '/Lamp/Mesh';
  expect(before[original + body]?.color).toBeTruthy();
  expect(before[modified + body]?.color).toBe(before[original + body].color);
  expect(after[original + body]).toEqual(before[original + body]);
  expect(after[modified + body]?.color).toBeTruthy();
  expect(after[modified + body].color).not.toBe(before[modified + body].color);
  expect(before[modified + lamp]).toBeDefined();
  expect(after[modified + lamp]).toBeUndefined();
  expect(after[original + lamp]).toBeDefined();
  expect(after[modified + '/Badge/Mesh']?.ktx2).toBe(true);
});
