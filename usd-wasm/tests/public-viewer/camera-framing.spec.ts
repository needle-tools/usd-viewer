import {expect, test} from './test';
import {openSettings, stageReady} from './workbench-menus';

const stage = `#usda 1.0
(
    defaultPrim = "World"
    upAxis = "Y"
    startTimeCode = 1
    endTimeCode = 2
)
def Xform "World" {
    def Sphere "Subject" {}
    def Scope "Crane" {
        def Camera "Camera" {
            float horizontalAperture = 40
            float verticalAperture = 20
            float horizontalApertureOffset = 3
            float focalLength.timeSamples = {1: 30, 2: 45}
            double3 xformOp:translate = (0, 0, 7)
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }
    def Scope "Dolly" {
        def Camera "Camera" {
            uniform token projection = "orthographic"
            float horizontalAperture = 40
            float verticalAperture = 80
            double3 xformOp:translate = (0, 0, 7)
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }
    def Camera "Review" (
        displayName = "Review Lens"
    ) {}
}
`;

for (const viewer of ['three', 'needle']) {
  test(`${viewer} fits the authored filmback and shares camera selection with Properties`, async ({page}) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(url => url.pathname === '/camera-framing.usda', route => route.fulfill({body: stage, contentType: 'text/plain'}));
    await page.goto(`/?viewer=${viewer}&render=basic&file=/camera-framing.usda`);
    await stageReady(page);
    await page.evaluate(() => {
      const w = window as any;
      w.usdHydra.setPlaying(false);
      w.usdWorkbench.openPanel('properties');
    });
    const properties = page.getByRole('combobox', {name: 'Active camera', exact: true});
    await expect(properties.locator('option')).toHaveText([
      'Free camera', 'Crane / Camera', 'Dolly / Camera', 'Review Lens',
    ]);
    await properties.selectOption('/World/Crane/Camera');
    const view = page.locator('select[aria-label="Camera"]');
    await expect(view).toHaveValue('/World/Crane/Camera');

    const sample = () => page.evaluate(() => {
      const w = window as any;
      const source = w.usdRenderCamera;
      const fitted = w.usdViewportCamera;
      const viewportElement = w.usdWorkbench.viewport as HTMLElement;
      const viewport = viewportElement.getBoundingClientRect();
      const gate = viewportElement.querySelector('.usd-camera-mask > div')!.getBoundingClientRect();
      const m = fitted.projectionMatrix.elements;
      const lens = source.projectionMatrix.elements;
      return {
        aspect: gate.width / gate.height,
        viewportAspect: viewport.width / viewport.height,
        pixelScale: (m[0] * viewport.width) / (m[5] * viewport.height),
        lensShift: m[8] / m[0] - lens[8] / lens[0],
        scale: m[5],
        orthographic: fitted.isOrthographicCamera === true,
        sourcePath: source.userData.usdPath,
        authoredAspect: source.userData.usdFilmbackAspect,
        engineUsesFit: !w.needleEngineContext || w.needleEngineContext.mainCamera === fitted,
      };
    });
    await expect.poll(async () => (await sample()).aspect).toBeCloseTo(2, 2);
    const first = await sample();
    expect(first.pixelScale).toBeCloseTo(1, 2);
    expect(first.lensShift).toBeCloseTo(0, 5);
    expect(first.engineUsesFit).toBe(true);
    await page.evaluate(() => (window as any).usdHydra.setTime(2));
    await expect.poll(async () => (await sample()).scale).toBeGreaterThan(first.scale);

    await page.setViewportSize({width: 870, height: 920});
    await expect.poll(async () => (await sample()).viewportAspect).not.toBeCloseTo(first.viewportAspect, 2);
    await expect.poll(async () => (await sample()).pixelScale).toBeCloseTo(1, 2);
    expect((await sample()).authoredAspect).toBe(2);

    await openSettings(page);
    await view.selectOption('/World/Dolly/Camera');
    await page.keyboard.press('Escape');
    await page.evaluate(() => (window as any).usdWorkbench.openPanel('properties'));
    await expect(properties).toHaveValue('/World/Dolly/Camera');
    await expect.poll(async () => (await sample()).aspect).toBeCloseTo(0.5, 2);
    const ortho = await sample();
    expect(ortho.orthographic).toBe(true);
    expect(ortho.pixelScale).toBeCloseTo(1, 2);

    await properties.selectOption('');
    await expect(view).toHaveValue('');
    await expect(page.locator('.usd-camera-mask')).toBeHidden();
    expect(errors).toEqual([]);
  });
}
