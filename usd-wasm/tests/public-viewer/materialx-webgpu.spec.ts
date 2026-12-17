import {test, expect} from './test';
import {stageReady} from './workbench-menus';

test('raw MaterialX textures and tangent-space normals compile in a WebGPU surface', async ({page}) => {
  const errors: string[] = [];
  page.on('console', message => {
    if (/GPUValidationError|Render pipeline creation failed|WebGPU Device Lost|AttributeNode: Vertex attribute "tangent"/.test(message.text())) errors.push(message.text());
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
    float3 xformOp:rotateXYZ = (19, 49, 33)
    uniform token[] xformOpOrder = ["xformOp:rotateXYZ"]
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
        float3 inputs:normal.connect = </Brass/NormalMap.outputs:out>
        token outputs:out
    }
    def Shader "CoatRoughness"
    {
        uniform token info:id = "ND_tiledimage_float"
        asset inputs:file = @./materialx/textures/checker.png@ (
            colorSpace = "raw"
        )
        float outputs:out
    }
    def Shader "NormalMap"
    {
        uniform token info:id = "ND_normalmap_float"
        float3 inputs:in = (0.5, 0.5, 1)
        float3 outputs:out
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
      if (object.material?.name === 'Brass' && object.material.clearcoatRoughnessNode && object.material.normalNode) {
        nodeMaterial = object.geometry.getAttribute('tangent')?.count === object.geometry.getAttribute('position').count;
      }
    });
    return nodeMaterial;
  });
  expect(brass).toBe(true);
  expect(errors).toEqual([]);

  const viewport = page.locator('.usd-viewport canvas').first();
  const mapped = await viewport.screenshot();
  await page.evaluate(async () => {
    const viewer = window as any;
    viewer.usdHydra.scene.traverseVisible((object: any) => {
      if (object.material?.name !== 'Brass') return;
      object.material.normalNode = null;
      object.material.needsUpdate = true;
    });
    viewer.renderUsdFrame();
    await viewer.renderer.backend.device.queue.onSubmittedWorkDone();
  });
  const geometric = await viewport.screenshot();
  const error = await page.evaluate(async images => {
    const readPixels = async (data: string) => {
      const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      bitmap.close();
      return pixels;
    };
    const [a, b] = await Promise.all(images.map(readPixels));
    return a.reduce((sum, channel, index) => sum + Math.abs(channel - b[index]), 0) / a.length;
  }, [mapped.toString('base64'), geometric.toString('base64')]);
  // A neutral tangent-space normal should reproduce the geometric normal on the rotated sphere.
  expect(error).toBeLessThan(1);
});

for (const materialX of [true, false]) {
  test(`${materialX ? 'MaterialX' : 'Preview Surface'} renders with MaterialX displacement`, async ({page}) => {
    const source = '/test-fixtures/mixed-displacement.usda';
    const surfaceOutput = materialX ? 'out' : 'surface';
    await page.context().route(url => url.pathname === source, route => route.fulfill({
      contentType: 'text/plain',
      body: `#usda 1.0
(
    startTimeCode = 1
    endTimeCode = 20
)
def Sphere "Sample" (prepend apiSchemas = ["MaterialBindingAPI"])
{
    rel material:binding = </Red>
}

def Material "Red"
{
    token outputs:${materialX ? 'mtlx:' : ''}surface.connect = </Red/Surface.outputs:${surfaceOutput}>
    token outputs:mtlx:displacement.connect = </Red/Displacement.outputs:out>
    def Shader "Surface"
    {
        uniform token info:id = "${materialX ? 'ND_standard_surface_surfaceshader' : 'UsdPreviewSurface'}"
        color3f inputs:${materialX ? 'base_color' : 'diffuseColor'} = (0.8, 0.1, 0.03)
        token outputs:${surfaceOutput}
    }
    def Shader "Displacement"
    {
        uniform token info:id = "${materialX ? 'ND_displacement_vector3' : 'ND_displacement_float'}"
        ${materialX ? 'float3 inputs:displacement = (0.15, 0.05, 0.3)' : 'float inputs:displacement = 0.3'}
        ${materialX ? 'float3 inputs:displacement.timeSamples = {1: (0.15, 0.05, 0.3), 20: (0.3, 0.05, 0.1)}'
          : 'float inputs:displacement.timeSamples = {1: 0.3, 20: 0.4}'}
        token outputs:out
    }
}
`,
    }));
    await page.goto('/?viewer=three&render=beauty&file=' + encodeURIComponent(source));
    await stageReady(page);
    const readMaterial = () => page.evaluate(async () => {
      const {usdHydra} = window as any;
      await usdHydra.materialsReady();
      let result;
      usdHydra.scene.traverseVisible((object: any) => {
        if (object.material?.name !== 'Red') return;
        result = {
          uuid: object.material.uuid,
          surfaceNode: Boolean(object.material.colorNode),
          red: object.material.color.r,
          displacement: Boolean(object.material.positionNode),
          tangents: object.geometry.hasAttribute('tangent'),
        };
      });
      return result;
    });
    const material = await readMaterial();
    expect(material).toMatchObject(materialX
      ? {surfaceNode: true, displacement: true, tangents: true}
      : {surfaceNode: false, red: expect.closeTo(0.8), displacement: true});
    await page.evaluate(async () => {
      const {usdHydra} = window as any;
      usdHydra.setPlaying(false);
      await usdHydra.setTime(20);
    });
    expect(await readMaterial()).toEqual(material);
    await page.evaluate(async () => {
      await (window as any).usdRenderModes.setMode('pathtraced');
    });
    await expect.poll(() => page.evaluate(() => (window as any).usdRenderModes.samples)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).usdRenderModes.mode)).toBe('pathtraced');
  });
}

test('the displacement examples preserve bindings and play authored displacement samples', async ({app}) => {
  const {page, load} = await app('viewer=three&render=beauty&waitForMaterials=1');
  const base = '/test-fixtures/coverage/shading/mx_';
  for (const name of ['scalar_displacement', 'displacement_offset', 'displacement_relief', 'displacement_binding']) {
    await load(base + name + '.usda');
    const meshes = await page.evaluate(async () => {
      const {usdHydra} = window as any;
      await usdHydra.materialsReady();
      const results: Record<string, boolean> = {};
      usdHydra.scene.traverseVisible((object: any) => {
        const path = object.userData.usdPath;
        if (object.isMesh && path?.startsWith('/World/Display/')) {
          results[path.split('/').pop()] = Boolean(object.material.positionNode);
        }
      });
      return results;
    });
    expect(meshes).toMatchObject({Artifact:true});
    if (name === 'displacement_offset') expect(meshes.Control).toBe(true);
    if (name === 'displacement_binding') expect(meshes.Control).toBe(false);
  }

  await load(base + 'displacement_pulse.usda');
  const seek = (time: number) => page.evaluate(async time => {
    const w = window as any;
    w.usdHydra.setPlaying(false);
    await w.usdHydra.setTime(time);
    await w.usdHydra.materialsReady();
    w.renderUsdFrame();
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
  }, time);
  await seek(1);
  const materialAtStart = await page.evaluate(() => {
    const w = window as any;
    let material;
    w.usdHydra.scene.traverseVisible((object: any) => {
      if (object.userData.usdPath === '/World/Display/Artifact') {
        material = {uuid: object.material.uuid, version: object.material.version};
      }
    });
    return material;
  });
  expect(materialAtStart).toBeDefined();
  const canvas = page.locator('canvas.usd-viewer-three-canvas').first();
  const purplePixels = async () => page.evaluate(async data => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const {data: pixels} = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] - pixels[i + 1] > 10 && pixels[i + 2] - pixels[i + 1] > 15) count++;
    }
    return count;
  }, (await canvas.screenshot()).toString('base64'));
  const start = await purplePixels();
  expect(start).toBeGreaterThan(1000);
  await seek(37);
  expect(await purplePixels()).toBeGreaterThan(start * 1.5);
  expect(await page.evaluate(() => {
    let material;
    (window as any).usdHydra.scene.traverseVisible((object: any) => {
      if (object.userData.usdPath === '/World/Display/Artifact') {
        material = {uuid: object.material.uuid, version: object.material.version};
      }
    });
    return material;
  })).toEqual(materialAtStart);
  await seek(73);
  expect(Math.abs(await purplePixels() - start)).toBeLessThan(start * .1);
});
