import type {Page} from '@playwright/test';
import {test, expect} from './test';
import {openFiles, stageReady} from './workbench-menus';

test('a local glTF keeps its sidecar when opened as the root in Needle Engine', async ({page}) => {
  await page.goto('/?viewer=needle&workspace=studio&render=basic');
  await page.waitForFunction(() => (window as any).__usdViewerRuntimeReady);
  await page.evaluate(async () => {
    const root = new File(['#usda 1.0\ndef Cube "Original" {}\n'], 'root.usda');
    const files = [root, ...await Promise.all(['turntable.gltf', 'turntable.bin'].map(async name => {
      const response = await fetch('/test-fixtures/coverage/gltf-features/' + name);
      return new File([await response.blob()], name);
    }))];
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    window.dispatchEvent(new DragEvent('drop', {dataTransfer:transfer, bubbles:true, cancelable:true}));
  });
  await stageReady(page);
  await openFiles(page);
  await page.evaluate(() => (window as any).usdWorkbench.dock.getPanel('code').api.maximize());
  await expect(page.locator('.usd-code')).toHaveAttribute('data-sidebar','true');
  const gltf = page.getByRole('treeitem', {name:'turntable.gltf', exact:true});
  await gltf.dblclick();
  await expect(page).toHaveTitle(/turntable\.gltf — USD Studio/);
  await stageReady(page);
  await expect(gltf).toHaveAccessibleDescription('Stage root');
  await expect(page.getByRole('treeitem', {name:'turntable.bin', exact:true})).toBeVisible();
  const duration = await page.evaluate(() => {
    const {startTimeCode, endTimeCode, timeCodesPerSecond} = (window as any).usdHydra.stageMetadata();
    return (endTimeCode - startTimeCode) / timeCodesPerSecond;
  });
  expect(duration).toBeCloseTo(3);
  await page.goBack();
  await expect(page).toHaveTitle(/root\.usda — USD Studio/);
  await stageReady(page);
  await page.goForward();
  await expect(page).toHaveTitle(/turntable\.gltf — USD Studio/);
  await stageReady(page);
  await expect(gltf).toHaveAccessibleDescription('Stage root');
});

const fixturePath = (suite: string, file: string) => `/test-fixtures/coverage/${suite}/${file}`;
const viewer = 'viewer=three&workspace=studio&render=beauty';

function sampleMesh(page: Page, path: string, time: number) {
  return page.evaluate(async ({path, time}) => {
    const handle = (window as any).usdHydra;
    const {Box3} = await import('three');
    handle.setPlaying(false);
    await handle.setTime(time);
    await handle.materialsReady();
    handle.scene.updateMatrixWorld(true);
    let sample;
    handle.scene.traverseVisible((object: any) => {
      if (!object.isMesh || object.userData.usdPath !== path) return;
      const bounds = new Box3().setFromObject(object, true);
      sample = {
        min: bounds.min.toArray(),
        max: bounds.max.toArray(),
        vertexColor: !!object.geometry.attributes.color,
      };
    });
    if (!sample) throw new Error(`No visible mesh at ${path}`);
    return sample as {min: number[]; max: number[]; vertexColor: boolean};
  }, {path, time});
}

test('the glTF punctual lights reach the Three viewer as three distinct emitters', async ({app}) => {
  const {load, page} = await app(viewer);
  await load(fixturePath('gltf-features', 'light-bench.glb'));
  const emitters = await page.evaluate(() => {
    const byName: Record<string, string> = {};
    (window as any).usdHydra.scene.traverse((object: any) => {
      if (object.isLight && object.userData.usdPath) byName[object.userData.usdPath.split('/').pop()] = object.type;
    });
    return byName;
  });
  expect(emitters).toMatchObject({Daylight:'DirectionalLight', CyanPoint:'PointLight', CoralSpot:'SpotLight'});
});

test('the animated glTF inherits motion and Draco preserves the weighted GLB deformation', async ({app}) => {
  const {load, page} = await app(viewer);
  await load(fixturePath('gltf-features', 'turntable.gltf'));
  const lift = '/turntable/Axle/Lift/Beacon/Mesh';
  const rest = await sampleMesh(page, lift, 0), lifted = await sampleMesh(page, lift, .75);
  expect(lifted.max[1] - rest.max[1]).toBeCloseTo(.5);
  expect(Math.abs(lifted.max[0] - rest.max[0])).toBeGreaterThan(.6);

  const extent = [];
  for (const [file, prim] of [['flex-arm.glb', 'flex_arm'], ['flex-arm-draco.glb', 'flex_arm_draco']]) {
    await load(fixturePath('gltf-features', file));
    const arm = `/${prim}/FlexArm/Skeleton_SkelRoot/Mesh`;
    const initial = await sampleMesh(page, arm, 0), bent = await sampleMesh(page, arm, 1.5);
    expect(bent.max[1] - initial.max[1]).toBeGreaterThan(.5);
    expect(bent.vertexColor).toBe(true);
    const restored = await sampleMesh(page, arm, 0);
    expect(restored).toEqual(initial);
    extent.push(bent.max);
  }
  for (const [axis, position] of extent[0].entries()) expect(extent[1][axis]).toBeCloseTo(position, 2);
});

test('the world-locked gauge ignores its animated parent transform', async ({app}) => {
  const {load, page} = await app(viewer);
  await load(fixturePath('scene-lessons', 'reset-transform.usda'));
  const carriage = '/World/Lift/Carriage', gauge = '/World/Lift/Gauge';
  const low = await sampleMesh(page, carriage, 0), high = await sampleMesh(page, carriage, 24);
  expect(high.max[1] - low.max[1]).toBeCloseTo(1.25);
  expect(await sampleMesh(page, gauge, 24)).toEqual(await sampleMesh(page, gauge, 0));
});
