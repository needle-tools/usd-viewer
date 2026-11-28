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
            double3 xformOp:translate.timeSamples = {1: (0, 1, 8), 25: (2, 1, 8)}
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }
}
`;
const gallery = (root: string) => `#usda 1.0
def Xform "${root}"
{
    def DistantLight "Sun" {}
    def Sphere "Exhibit"
    {
        double radius = 1
    }
}
`;

test('USD Museum opens the full tour and wing tours in the viewer on their authored cameras', async ({page}) => {
  const received = new Set<string>();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(url => url.href.startsWith(raw), route => {
    const relative = route.request().url().slice(raw.length).split('/').slice(1).join('/');
    received.add(relative);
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
  await fullTour.click();
  await stageReady(page);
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
  expect(received).toContain('cameras/tour.usda');
  expect(received).toContain('cameras/gallery.usda');
  await expect(page.locator('select[aria-label="Camera"]')).toHaveValue('/cameras/cameras/tour_cam');
  const result = await page.evaluate(async () => {
    const w = window as any;
    w.usdHydra.setPlaying(false);
    await w.usdHydra.setTime(25);
    return {
      cameraX: w.usdRenderCamera.matrix.elements[12],
      exhibit: !!w.usdRoot.getObjectByName('Exhibit'),
    };
  });
  expect(result).toEqual({cameraX: 2, exhibit: true});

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

  await page.reload();
  await stageReady(page);
  await expect(page.locator('select[aria-label="Camera"]')).toHaveValue('/cameras/cameras/tour_cam');
});
