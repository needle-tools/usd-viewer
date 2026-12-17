import {test, expect} from './test';
import {stageReady} from './workbench-menus';

const source = 'https://assets.example.test/models/animated.gltf?download=1';
const binary = Buffer.alloc(68);
const samples = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 2];
samples.forEach((value, i) => binary.writeFloatLE(value, 4 * i));
const model = {
  asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}],
  nodes: [{name: 'MovingTriangle', mesh: 0}],
  meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
  buffers: [{uri: '../buffers/two%20seconds.bin', byteLength: binary.length}],
  bufferViews: [{buffer: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 8},
    {buffer: 0, byteOffset: 44, byteLength: 24}],
  accessors: [
    {bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]},
    {bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [2]},
    {bufferView: 2, componentType: 5126, count: 2, type: 'VEC3'},
  ],
  animations: [{samplers: [{input: 1, output: 2}], channels: [{sampler: 0, target: {node: 0, path: 'translation'}}]}],
};

for (const viewer of ['three', 'needle']) test(`${viewer}: a remote glTF imports its sidecar into USD and scrubs its clip`, async ({page, context}) => {
  const headers = {'access-control-allow-origin': '*'};
  await context.route(source, route => route.fulfill({json: model, headers}));
  await context.route('https://assets.example.test/buffers/two%20seconds.bin', route => route.fulfill({
    body: binary, contentType: 'application/octet-stream', headers,
  }));
  await page.goto(`/?viewer=${viewer}&workspace=studio&render=basic&file=${encodeURIComponent(source)}`);
  await stageReady(page);
  await page.evaluate(() => (window as any).usdWorkbench.openPanel('timeline'));
  const timeline = page.getByRole('slider', {name: 'Time code', exact: true});
  await expect(timeline).toBeVisible();
  await page.evaluate(() => (window as any).usdHydra.setPlaying(false));
  const duration = await page.evaluate(() => {
    const {startTimeCode, endTimeCode, timeCodesPerSecond} = (window as any).usdHydra.stageMetadata();
    return (endTimeCode - startTimeCode) / timeCodesPerSecond;
  });
  expect(duration).toBeCloseTo(2);
  await timeline.press('End');
  await expect.poll(() => page.evaluate(() => {
    const handle = (window as any).usdHydra;
    return handle.getTime() / handle.stageMetadata().timeCodesPerSecond;
  })).toBeCloseTo(2);
});

test('the turntable scrubs and steps between whole time codes', async ({page}) => {
  await page.goto('/?viewer=three&render=beauty&file=/test-fixtures/coverage/gltf-features/turntable.gltf');
  await stageReady(page);
  await page.evaluate(() => (window as any).usdWorkbench.openPanel('timeline'));
  const slider = page.getByRole('slider', {name:'Time code'});
  const clock = page.getByRole('spinbutton', {name:'Current frame'});
  await expect(slider).toBeVisible();
  const current = () => page.evaluate(() => (window as any).usdHydra.renderedTime);
  const beaconHeight = () => page.evaluate(() => {
    const root = (window as any).usdRoot;
    root.updateMatrixWorld(true);
    let height = NaN;
    root.traverse((object: any) => {
      if (object.userData.usdPath === '/turntable/Axle/Lift/Beacon/Mesh') height = object.matrixWorld.elements[13];
    });
    return height;
  });
  expect(await page.evaluate(() => (window as any).usdHydra.stageMetadata().timeCodesPerSecond)).toBe(1);
  const box = (await slider.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(current).toBeCloseTo(1.5, 2);
  await expect(clock).toHaveValue('1.5');
  const middleHeight = await beaconHeight();
  await slider.press('ArrowRight');
  await expect.poll(current).toBeCloseTo(1.5 + 1 / 24, 5);
  expect((await beaconHeight()) - middleHeight).toBeCloseTo(1 / 36, 5);
  await page.getByRole('button', {name:'Previous frame'}).click();
  await expect.poll(current).toBeCloseTo(1.5, 5);
  await slider.press('End');
  await expect.poll(current).toBe(3);
});
