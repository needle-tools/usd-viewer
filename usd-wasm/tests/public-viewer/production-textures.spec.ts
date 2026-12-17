import {test, expect} from './test';
import {stageReady} from './workbench-menus';

test('Spark can encode equal-sized linear and sRGB textures on one WebGPU device', async ({page}) => {
  await page.goto('/?viewer=three&render=basic');
  const result = await page.evaluate(async () => {
    const {WebGPURenderer} = await import('three/webgpu');
    const {createViewerTextureCompressor} = await import('/viewer-texture-compression.js');
    const renderer = new WebGPURenderer();
    await renderer.init();
    const device = (renderer.backend as any).isWebGPUBackend && (renderer.backend as any).device as GPUDevice;
    const compressor = device && createViewerTextureCompressor(renderer);
    if (!compressor) { renderer.dispose(); return null; }
    const canvas = new OffscreenCanvas(16, 16);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#4381fb';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const image = await canvas.convertToBlob();
    const encoded = [];
    device.pushErrorScope('validation');
    try {
      for (const srgb of [false, true, false]) {
        encoded.push(await compressor.encode(image, {width:16,height:16,srgb}));
      }
      const error = await device.popErrorScope();
      return {error:error?.message ?? null, ready:encoded.map(Boolean)};
    } finally {
      for (const texture of encoded) texture?.dispose();
      compressor.dispose();
      renderer.dispose();
    }
  });
  test.skip(result === null, 'WebGPU texture compression is unavailable');
  expect(result).toEqual({error:null,ready:[true,true,true]});
});

for (const viewer of ['three','needle']) for (const name of ['ktx2-mosaic','image-formats','exr-neon']) {
  test(`${viewer}: ${name} renders decoded material textures`, async ({page}, info) => {
    const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'||/Error loading USD material texture/.test(m.text()))errors.push(m.text());});
    await page.goto(`/?viewer=${viewer}&render=beauty&assetCache=0&file=/test-fixtures/coverage/textures/${name}.usda`);
    await stageReady(page);await page.evaluate(async()=>await (window as any).usdHydra.materialsReady());
    const textures=await page.evaluate(async()=>{
      const w=window as any,T=await import('three'),maps:any[]=[];
      w.usdHydra.scene.traverse((o:any)=>{if(o.isMesh)for(const m of [o.material].flat())for(const slot of ['map','emissiveMap']){
        const t=m?.[slot];if(!t)continue;const values=t.image?.data;
        let maximum=0;if(values)for(let i=0;i<values.length;i++)maximum=Math.max(maximum,t.type===T.HalfFloatType?T.DataUtils.fromHalfFloat(values[i]):values[i]);
        maps.push({slot,name:t.name,compressed:!!t.isCompressedTexture,colorSpace:t.colorSpace,width:t.image?.width,maximum});
      }});return maps;
    });
    if(name==='ktx2-mosaic'){
      expect(textures.filter(t=>t.name.endsWith('.ktx2')).length).toBeGreaterThan(0);
      expect(textures.every(t=>t.compressed&&t.colorSpace==='srgb')).toBe(true);
    }else if(name==='exr-neon'){
      expect(textures.some(t=>t.slot==='emissiveMap'&&t.name.endsWith('.exr')&&t.maximum>3&&t.width===128&&t.colorSpace==='srgb-linear')).toBe(true);
    }else for(const extension of ['png','jpg','tga'])expect(textures.some(t=>t.name.endsWith('.'+extension))).toBe(true);
    await page.mouse.move(0,0);await page.waitForTimeout(600);await page.screenshot({path:info.outputPath('render.png')});
    expect(errors).toEqual([]);
  });
}

test('KTX2 scalar channel remapping decodes readable samples without disturbing its compressed color map',async({page})=>{
  await page.goto('/?viewer=three&render=beauty&assetCache=0&file=/test-fixtures/coverage/textures/ktx2-mosaic.usda');await stageReady(page);
  const result=await page.evaluate(async()=>{
    const w=window as any;await w.usdHydra.materialsReady();
    const sh=w.usdStage.GetPrimAtPath('/World/Looks/Mosaic/Surface'),rough=sh.GetAttribute('inputs:roughness');
    await w.usdStagePanel.edit(()=>{rough.AddConnection('/World/Looks/Mosaic/Texture.outputs:r');});await w.usdHydra.materialsReady();
    const values:any[]=[];w.usdHydra.scene.traverse((o:any)=>{const m=o.material;if(m?.map?.name.endsWith('.ktx2'))values.push({compressed:m.map.isCompressedTexture,readable:m.roughnessMap?.isDataTexture,data:!!m.roughnessMap?.image?.data,distinct:m.map.source!==m.roughnessMap?.source});});return values;
  });
  expect(result.length).toBeGreaterThan(0);expect(result.every(v=>v.compressed&&v.readable&&v.data&&v.distinct), JSON.stringify(result)).toBe(true);
});

for(const name of ['shot','lookdev']) test(`production ${name}: layers, payloads, variants and USDZ export compose together`,async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`/?viewer=three&render=beauty&assetCache=0&file=/test-fixtures/coverage/production/${name}.usda`);await stageReady(page);
  const result=await page.evaluate(async name=>{
    const w=window as any;await w.usdHydra.materialsReady();const {setVariant}=await import('/usd/scene/index.js');
    const path=name==='shot'?'/World/Robots/Coral':'/World/Robot';
    const layers=w.usdStage.GetUsedLayers(false).map((l:any)=>l.displayName);
    await setVariant(w.usdHydra,path,'finish','Gold');await w.usdHydra.materialsReady();
    const selection=w.usdStage.GetPrimAtPath(path).GetVariantSelection('finish');
    const bytes=await w.usdHydra.exportUsdz();const {getUsdModule}=await import('/usd/index.js'),USD=await getUsdModule();
    USD.FS_createDataFile('/tmp','composition-roundtrip.usdz',bytes,true,true,true);const reopened=await USD.OpenStage('/tmp/composition-roundtrip.usdz');
    let restored;try{restored=reopened.GetPrimAtPath(path).GetVariantSelection('finish');}finally{USD.ReleaseStage(reopened);USD.FS_unlink('/tmp/composition-roundtrip.usdz');}
    return {layers,selection,restored,bytes:bytes.length};
  },name);
  expect(result.layers).toEqual(expect.arrayContaining(['model.usda','looks.usda','geometry.usda']));
  expect(result.selection).toBe('Gold');expect(result.restored).toBe('Gold');expect(result.bytes).toBeGreaterThan(1000);
  await page.screenshot({path:info.outputPath('assembly.png')});expect(errors).toEqual([]);
});

test('WebGPU draws separate atlas regions from one GPU image and preserves both export transforms', async ({page}) => {
  await page.goto('/?viewer=three&render=basic');
  const result = await page.evaluate(async () => {
    const T = await import('three/webgpu');
    const {createWebGpuSupport} = await import('/usd/renderers/index.js');
    const {GLTFExporter} = await import('three/addons/exporters/GLTFExporter.js');
    const renderer = new T.WebGPURenderer();
    await renderer.init();
    const pool = (await createWebGpuSupport({lazyAreaLights:true})).createAtlasTextures();
    const canvas = document.createElement('canvas');
    canvas.width = 4; canvas.height = 2;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 2, 2);
    ctx.fillStyle = 'blue'; ctx.fillRect(2, 0, 2, 2);
    const atlas = new T.CanvasTexture(canvas);
    const scene = new T.Scene(), geometry = new T.PlaneGeometry(1, 1);
    const materials = [0, 0.5].map(offset => {
      const map = atlas.clone();
      map.matrixAutoUpdate = false; map.repeat.x = 0.5; map.offset.x = offset; map.updateMatrix();
      const material = new T.MeshPhysicalNodeMaterial({color:0, emissive:0xffffff, emissiveMap:map});
      pool.configure(material);
      const mesh = new T.Mesh(geometry, material);
      mesh.position.x = offset * 2 - 0.5;
      scene.add(mesh);
      return material;
    });
    const camera = new T.OrthographicCamera(-1, 1, 0.5, -0.5, 0.1, 10);
    camera.position.z = 2;
    const target = new T.RenderTarget(32, 16);
    renderer.setRenderTarget(target);
    async function pixels() {
      renderer.render(scene, camera);
      return Promise.all([8, 24].map(async x => {
        const data = await renderer.readRenderTargetPixelsAsync(target, x, 8, 1, 1);
        return Array.from(data).slice(0, 3);
      }));
    }
    try {
      scene.children[1].visible = false;
      await pixels();
      const initial = renderer.info.memory.textures;
      scene.children[1].visible = true;
      const rendered = await pixels(), additional = renderer.info.memory.textures - initial;
      const gltf = await new GLTFExporter().parseAsync(scene, {});
      const offsets = gltf.materials.map((m: any) =>
        m.emissiveTexture.extensions?.KHR_texture_transform?.offset?.[0] || 0);
      materials[0].emissiveMap.offset.x = 0.5;
      materials[0].emissiveMap.updateMatrix();
      const edited = await pixels();
      const otherCanvas = document.createElement('canvas');
      otherCanvas.width = otherCanvas.height = 1;
      const otherContext = otherCanvas.getContext('2d')!;
      otherContext.fillStyle = '#00ff00'; otherContext.fillRect(0, 0, 1, 1);
      const original = materials[1].emissiveMap;
      materials[1].emissiveMap = new T.CanvasTexture(otherCanvas);
      materials[1].needsUpdate = true;
      const replaced = await pixels();
      materials[1].emissiveMap.dispose();
      materials[1].emissiveMap = original;
      materials[1].needsUpdate = true;
      // Releasing one view leaves the other material's image usable.
      scene.remove(scene.children[0]);
      materials[0].emissiveMap.dispose();
      const remaining = (await pixels())[1];
      return {rendered, additional, offsets, edited, replaced, remaining};
    } finally {
      renderer.setRenderTarget(null);
      for (const m of materials) { m.emissiveMap.dispose(); m.dispose(); }
      pool.dispose(); target.dispose(); atlas.dispose(); geometry.dispose(); renderer.dispose();
    }
  });
  expect(result).toEqual({ rendered:[[255,0,0], [0,0,255]], additional:0, offsets:[0,0.5],
    edited:[[0,0,255], [0,0,255]], replaced:[[0,0,255], [0,255,0]], remaining:[0,0,255] });
});

test('alpha-tested surfaces use the opacity mask independently of red', async ({page}) => {
  await page.goto('/?viewer=three&render=basic');
  const masks = await page.evaluate(async () => {
    const T = await import('three/webgpu');
    const {createWebGpuSupport} = await import('/usd/renderers/index.js');
    const renderer = new T.WebGPURenderer();
    await renderer.init();
    const support = await createWebGpuSupport({lazyAreaLights:true});
    const scene = new T.Scene();
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;
    const target = new T.RenderTarget(16, 8);
    const canvas = document.createElement('canvas');
    canvas.width = 2; canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'lime'; ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = 'red'; ctx.fillRect(1, 0, 1, 1);
    const mask = new T.CanvasTexture(canvas);
    mask.matrixAutoUpdate = false;
    const geometry = new T.PlaneGeometry(2, 2);
    try {
      renderer.setRenderTarget(target);
      const results = [];
      for (const shareImages of [true, false]) {
        const pool = support.createAtlasTextures(shareImages);
        const material = new T.MeshPhysicalNodeMaterial({color:0, emissive:0xffffff, alphaMap:mask, alphaTest:0.5});
        const mesh = new T.Mesh(geometry, material);
        scene.add(mesh);
        try {
          pool.configure(material);
          renderer.render(scene, camera);
          results.push(await Promise.all([4, 12].map(async x =>
            (await renderer.readRenderTargetPixelsAsync(target, x, 4, 1, 1))[0])));
        } finally {
          scene.remove(mesh);
          material.dispose(); pool.dispose();
        }
      }
      return results;
    } finally {
      renderer.setRenderTarget(null);
      mask.dispose(); geometry.dispose(); target.dispose(); renderer.dispose();
    }
  });
  expect(masks).toEqual([[255, 0], [255, 0]]);
});
