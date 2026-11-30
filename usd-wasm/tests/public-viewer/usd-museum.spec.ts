import {expect, test} from './test';
import {openSamples, openSettings, selectExampleFolder, stageReady} from './workbench-menus';

const raw = 'https://raw.githubusercontent.com/beersandrew/usd-museum/';
const tour = (root: string) => `#usda 1.0
(
    defaultPrim = "${root}"
    startTimeCode = 1
    endTimeCode = 25
    subLayers = [@./gallery.usda@]
)
over "${root}"
{
    def Scope "cameras"
    {
        def Camera "tour_cam"
        {
            float exposure.timeSamples = {1: 0, 25: 1}
            double3 xformOp:translate.timeSamples = {1: (0, 1, 8), 25: (2, 1, 8)}
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }
}
`;
const gallery = (root: string) => `#usda 1.0
def Xform "${root}" (prepend variantSets = "wrap")
{
    def DistantLight "Sun" {}
    variantSet "wrap" = {
        "checks" {
            def Sphere "Exhibit" {
                double radius = 1
            }
        }
    }
}
`;

test('USD Museum tours use their authored cameras and published variant fallbacks', async ({page}) => {
  const received = new Set<string>();
  let layerRequests = 0;
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route(url => url.href.startsWith(raw), route => {
    const relative = route.request().url().slice(raw.length).split('/').slice(1).join('/');
    received.add(relative);
    if (relative.endsWith('.usda')) layerRequests++;
    if (relative.endsWith('.jpg')) return route.fulfill({status: 204});
    if (relative === 'tour.usda') return route.fulfill({contentType: 'text/plain', body: tour('museum')});
    if (relative === 'gallery.usda') return route.fulfill({contentType: 'text/plain', body: gallery('museum')});
    if (relative === 'cameras/tour.usda') return route.fulfill({contentType: 'text/plain', body: tour('cameras')});
    if (relative === 'cameras/gallery.usda') return route.fulfill({contentType: 'text/plain', body: gallery('cameras')});
    return route.fulfill({status: 404});
  });

  await page.goto('/?viewer=three&render=basic');
  await openSamples(page);
  await selectExampleFolder(page, 'usd-museum');

  const fullTour = page.locator('.gallery-card[data-name="Full Museum Tour"]');
  await expect(page.locator('#examples-source')).toHaveText('USD Museum · CC0');
  const ordinaryOrigin = await page.evaluate(() => performance.timeOrigin);
  await fullTour.click();
  await stageReady(page);
  const museumOrigin = await page.evaluate(() => performance.timeOrigin);
  expect(museumOrigin).not.toBe(ordinaryOrigin);
  expect(new URL(page.url()).searchParams.get('render')).toBe('basic');
  expect(received).toContain('tour.usda');
  expect(received).toContain('gallery.usda');
  expect(new URL(page.url()).searchParams.get('file')).toMatch(/raw\.githubusercontent\.com\/beersandrew\/usd-museum\/[^/]+\/tour\.usda$/);
  await expect(page.locator('select[aria-label="Camera"]')).toHaveValue('/museum/cameras/tour_cam');

  await page.locator('[data-sample-group="usd-museum:instancing"]').click();
  const pointInstancers = page.locator('.gallery-card[data-name="Point instancers"]');
  const pointFile = new URL((await pointInstancers.getAttribute('href'))!, page.url()).searchParams.get('file');
  expect(pointFile).toMatch(/raw\.githubusercontent\.com\/beersandrew\/usd-museum\/.*\/points\.usda$/);

  await page.locator('[data-sample-group="usd-museum:composition"]').click();
  await expect(page.locator('.gallery-card[data-name="Relocates"]')).toBeVisible();
  await expect(page.locator('.gallery-card[data-name="Cameras Tour"]')).toHaveCount(0);
  const search = page.getByRole('searchbox', {name: 'Search examples'});
  await search.fill('Cameras Tour');
  const wingTour = page.locator('.gallery-card[data-name="Cameras Tour"]');
  await expect(wingTour).toBeVisible();

  await wingTour.click();
  await stageReady(page);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(museumOrigin);
  expect(received).toContain('cameras/tour.usda');
  expect(received).toContain('cameras/gallery.usda');
  await expect(page.locator('select[aria-label="Camera"]')).toHaveValue('/cameras/cameras/tour_cam');
  const result = await page.evaluate(async () => {
    const w = window as any;
    w.usdHydra.setPlaying(false);
    await w.usdHydra.setTime(25);
    return {
      purposes: w.usdHydra.includedPurposes,
      cameraX: w.usdRenderCamera.matrix.elements[12],
      exhibit: !!w.usdRoot.getObjectByName('Exhibit'),
    };
  });
  expect(result).toEqual({cameraX: 2, exhibit: true, purposes: ['default', 'proxy']});

  const exposure = await page.evaluate(() => {
    const w = window as any, base = w.renderer.toneMappingExposure;
    let duringRender;
    const render = w.usdRenderModes.render;
    try {
      w.usdRenderModes.render = () => { duringRender = w.renderer.toneMappingExposure; };
      w.renderUsdFrame();
    } finally { w.usdRenderModes.render = render; }
    return [duringRender / base, w.renderer.toneMappingExposure / base];
  });
  expect(exposure).toEqual([2, 1]);

  const lighting = () => page.evaluate(() => {
    const w = window as any;
    const headlight = w.scene.children.find((light: any) => light.isPointLight && light.decay === 0 && light.visible);
    return { cameraX: headlight?.position.x ?? null, sunShadows: w.usdRoot.getObjectByName('Sun').castShadow };
  });
  await expect.poll(lighting).toEqual({cameraX: 2, sunShadows: false});
  await openSettings(page);
  const preset = page.getByRole('combobox', {name: 'Lighting', exact: true});
  await preset.selectOption('stage');
  await expect.poll(lighting).toEqual({cameraX: null, sunShadows: true});
  await preset.selectOption('auto');
  await expect.poll(lighting).toEqual({cameraX: 2, sunShadows: false});
  expect(errors).toEqual([]);

  const requestsBeforeReload = layerRequests;
  await page.reload();
  await stageReady(page);
  expect(layerRequests).toBe(requestsBeforeReload);
  await expect(page.locator('select[aria-label="Camera"]')).toHaveValue('/cameras/cameras/tour_cam');
});

test('opening local files from the museum reloads with their sidecars and ordinary USD defaults', async ({page}) => {
  const museum = raw + 'b76fc5a5a6aedd040e7d1cbcef0c3761e3890bc9/tour.usda';
  await page.context().route(museum, route => route.fulfill({body: gallery('museum')}));
  await page.goto('/?viewer=three&render=basic&file=' + encodeURIComponent(museum));
  await stageReady(page);
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await page.locator('input[type=file]').setInputFiles([
    {name: 'local.usda', mimeType: 'text/plain', buffer: Buffer.from('#usda 1.0\n( subLayers = [@./side.usda@] )\ndef Cube "Root" {}')},
    {name: 'side.usda', mimeType: 'text/plain', buffer: Buffer.from(gallery('local'))},
  ]);
  await page.waitForFunction(origin => performance.timeOrigin !== origin && !!(window as any).usdHydra, timeOrigin);
  await stageReady(page);
  const local = await page.evaluate(() => (window as any).usdHydra.readStage((stage: any) => {
    const prim = stage.GetPrimAtPath('/local');
    try { return [prim.IsValid(), prim.GetVariantSelection('wrap')]; }
    finally { prim.delete(); }
  }));
  expect(local).toEqual([true, '']);
});
