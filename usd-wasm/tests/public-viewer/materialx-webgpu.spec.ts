import {test, expect} from './test';
import {stageReady} from './workbench-menus';

test('scalar MaterialX tiled images compile in a WebGPU surface', async ({page}) => {
  const errors: string[] = [];
  page.on('console', message => {
    if (/GPUValidationError|Render pipeline creation failed|WebGPU Device Lost/.test(message.text())) errors.push(message.text());
  });
  const source = '/test-fixtures/tiled-coat.usda';
  await page.context().route(url => url.pathname === source, route => route.fulfill({
    contentType: 'text/plain',
    body: `#usda 1.0
def Sphere "Sample" (
    prepend apiSchemas = ["MaterialBindingAPI"]
)
{
    rel material:binding = </Brass>
}
def Material "Brass"
{
    token outputs:mtlx:surface.connect = </Brass/Surface.outputs:out>
    def Shader "Surface"
    {
        uniform token info:id = "ND_standard_surface_surfaceshader"
        color3f inputs:base_color = (0.8, 0.45, 0.16)
        float inputs:metalness = 1
        float inputs:coat = 1
        float inputs:coat_roughness.connect = </Brass/CoatRoughness.outputs:out>
        token outputs:out
    }
    def Shader "CoatRoughness"
    {
        uniform token info:id = "ND_tiledimage_float"
        asset inputs:file = @./materialx/textures/checker.png@
        float outputs:out
    }
}
`,
  }));
  await page.goto('/?viewer=three&render=beauty&file=' + encodeURIComponent(source));
  await stageReady(page);
  const brass = await page.evaluate(async () => {
    const viewer = window as any;
    await viewer.usdHydra.materialsReady();
    const device = viewer.renderer.backend.device;
    if (!device) throw new Error('This regression needs a WebGPU device.');
    viewer.renderUsdFrame();
    await device.queue.onSubmittedWorkDone();
    let nodeMaterial = false;
    viewer.usdHydra.scene.traverseVisible((object: any) => {
      if (object.material?.name === 'Brass' && object.material.clearcoatRoughnessNode) nodeMaterial = true;
    });
    return nodeMaterial;
  });
  expect(brass).toBe(true);
  expect(errors).toEqual([]);
});
