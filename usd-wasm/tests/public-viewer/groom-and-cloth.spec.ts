import {test, expect} from './test';

const base = '/test-fixtures/coverage/groom-and-cloth/';
const viewer = 'viewer=three&workspace=studio&render=beauty';

test('a clipped groom preserves the root, widths and UVs while its tips animate', async ({app}) => {
  const {page, load} = await app(viewer);
  await load(base + 'fox-groom.usda');
  const coat = await page.evaluate(async () => {
    const handle = (window as any).usdHydra;
    handle.setPlaying(false);
    const findCoat = () => {
      let coat: any;
      handle.scene.traverseVisible((object: any) => {
        if (object.userData.usdPath === '/World/Coat' && object.userData.usdPrimitiveType === 'basisCurves') coat = object;
      });
      if (!coat) throw new Error('Coat is missing from the rendered scene.');
      return coat;
    };
    const frames = [];
    let firstGeometry: any;
    for (const time of [24, 25, 39, 24]) {
      await handle.setTime(time);
      const geometry = findCoat().geometry;
      firstGeometry ??= geometry;
      const centers = geometry.userData.usdCurveSamples[0];
      const firstPoint = geometry.attributes.position;
      const uv = geometry.attributes.uv;
      const radius = (i: number, center: number[]) =>
        Math.hypot(firstPoint.getX(i) - center[0], firstPoint.getY(i) - center[1], firstPoint.getZ(i) - center[2]);
      frames.push({root:centers[0], tip:centers.at(-1), rootRadius:radius(0, centers[0]),
        tipRadius:radius((centers.length - 1) * 9, centers.at(-1)), strands:geometry.userData.usdCurveSamples.length,
        wrapUvs:[uv.getY(0),uv.getY(8)], sameGeometry:geometry === firstGeometry});
    }
    return frames;
  });
  const [before, after, gust, returned] = coat;
  expect(before.strands).toBeGreaterThan(1000);
  expect(before.root).toEqual(after.root);
  expect(before.root).toEqual(gust.root);
  expect(before.tip).not.toEqual(after.tip);
  expect(gust.tip).not.toEqual(after.tip);
  expect(before.tipRadius).toBeLessThan(before.rootRadius / 5);
  expect(before.wrapUvs[0]).toBeCloseTo(before.wrapUvs[1]);
  expect(coat.every(frame => frame.sameGeometry)).toBe(true);
  expect(returned).toEqual(before);
});

test('loose HTTP cloth clips animate and restore the intact seam after seeking backward', async ({app}) => {
  const {page, load} = await app(viewer);
  async function clothFrame(frame: number) {
    return page.evaluate(async frame => {
      const handle = (window as any).usdHydra;
      handle.setPlaying(false);
      await handle.setTime(frame);
      let positions: any;
      handle.scene.traverseVisible((object: any) => {
        if (object.isMesh && object.userData.usdPath === '/World/Banner') positions = object.geometry.attributes.position;
      });
      if (!positions) throw new Error('Banner is missing from the rendered scene.');
      let centerGap = Infinity, depth = 0;
      for (let index = 0; index < positions.count; index++) {
        if (positions.getY(index) > 1.24) continue;
        centerGap = Math.min(centerGap, Math.abs(positions.getX(index)));
        depth = Math.max(depth, Math.abs(positions.getZ(index)));
      }
      return {centerGap, depth};
    }, frame);
  }

  await load(base + 'wind-banner.usda');
  const initial = await clothFrame(1), underWind = await clothFrame(40);
  expect(underWind.depth - initial.depth).toBeGreaterThan(.1);
  expect(underWind.centerGap).toBeLessThan(.03);

  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/released-banner-1.usdc') && response.ok()),
    load(base + 'released-banner.usda'),
  ]);
  const intact = await clothFrame(24), released = await clothFrame(40);
  expect(intact.centerGap).toBeLessThan(.03);
  expect(released.centerGap).toBeGreaterThan(.1);
  expect(await clothFrame(24)).toEqual(intact);
  expect(await clothFrame(40)).toEqual(released);
});
