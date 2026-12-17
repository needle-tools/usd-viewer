import {selectExampleFolder, openAppMenu, openSamples, stageReady} from './workbench-menus';
import {test, expect, screenshotPixel} from './test';
import {testAssetLibrary} from '../fixtures/test-asset-library.js';

// Keep these local rendering checks independent of the web-font CDN.
test.beforeEach(async ({ page }) => {
  await page.route(/https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)\//, route => route.fulfill({ contentType: 'text/css', body: '' }));
});

test('Needle USD Test Assets lists the local fixture groups', async ({ page }) => {
    await page.goto('/?viewer=three');
    await openSamples(page);
    await selectExampleFolder(page,'needle');
    await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-label','Needle USD Test Assets examples');
    await expect(page.locator('#gallery-grid .gallery-card').first()).toBeVisible();
    await expect(page.locator('[data-sample-group="needle"] > span')).toHaveText('Needle USD Test Assets');
    await expect(page.locator('[data-library="usd-assets"], [data-library="simready"]')).toHaveCount(0);
    for (const group of ['MDL', 'Lights', 'MaterialX Volumes', 'MaterialX Graphs', 'MaterialX Displacement', 'Animated Materials', 'SimReady']) {
        const expected = testAssetLibrary.filter(asset => asset.group === group).map(asset => asset.label).sort();
        expect(expected.length).toBeGreaterThan(0);
        const item = page.locator(`#needle-group-tree [data-sample-group="needle:${encodeURIComponent(group)}"]`);
        await expect(item.locator('small')).toHaveText(String(expected.length));
        await item.click();
        const cards = page.locator('#gallery-grid .gallery-card');
        await expect.poll(() => cards.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.name).sort())).toEqual(expected);
    }
});

for (const [label, joint, mode] of [
    ['Steam Engine', '/SteamEngine/Joints/Crank', 'basic'],
    ['Harbor Crane', '/HarborCrane/Joints/Slew', 'beauty'],
]) test(`${label} opens from its gallery card and supports interaction`, async ({page}) => {
    await page.goto(`/?viewer=three&render=${mode}`);
    await openSamples(page);
    await selectExampleFolder(page, 'needle');
    await page.locator('#needle-group-tree [data-sample-group="needle:SimReady"]').click();
    const card = page.locator(`#gallery-grid [data-name="${label}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => card.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await card.click();
    await stageReady(page);
    await page.evaluate(() => (window as any).usdWorkbench.openPanel('simulation'));
    const interact = page.locator('#usd-physics-controls').getByRole('button', {name:'Interact', exact:true});
    await interact.click();
    await expect(interact).toHaveAttribute('aria-pressed', 'true');
    const state = await page.evaluate(jointPath => {
        const mechanism = (window as any).usdPhysics.simulation;
        const advanced = mechanism.setJointValue(jointPath, 40);
        return {advanced, unsupported:mechanism.unsupported};
    }, joint);
    expect(state).toEqual({advanced:true, unsupported:[]});
});

test('lighting variants change the authored light rig without a host environment', async ({ page }) => {
    await page.goto('/?viewer=three&file=/test-fixtures/coverage/lighting-mdl/studio-variants.usda');
    await page.waitForFunction(() => (window as any).usdHydra && (window as any).usdStage);
    await page.evaluate(() => (window as any).usdWorkbench.openPanel('properties'));
    const selection = page.locator('select[data-stage-variant="lighting"]');
    await expect(selection).toBeVisible();
    expect(await page.evaluate(() => (window as any).scene.environment === null)).toBe(true);
    await page.waitForTimeout(400);
    const before = await page.locator('canvas.usd-viewer-three-canvas').screenshot();
    await selection.selectOption('nightNeon');
    await page.waitForFunction(() => new URL(location.href).searchParams.get('stageVariant')?.endsWith('|lighting|nightNeon'));
    expect(await page.evaluate(() => (window as any).usdStage.GetPrimAtPath('/World/Lights').GetVariantSelection('lighting'))).toBe('nightNeon');
    await page.waitForTimeout(400);
    const after = await page.locator('canvas.usd-viewer-three-canvas').screenshot();
    const diff = await page.evaluate(async ([a, b]) => {
        const decode = async (base64: string) => {
            const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
            const canvas = document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
            const ctx = canvas.getContext('2d')!; ctx.drawImage(image,0,0); return ctx.getImageData(0,0,image.width,image.height).data;
        };
        const left=await decode(a), right=await decode(b); let changed=0;
        for(let i=0;i<left.length;i+=4) if(Math.abs(left[i]-right[i])+Math.abs(left[i+1]-right[i+1])+Math.abs(left[i+2]-right[i+2])>18) changed++;
        return changed;
    }, [before.toString('base64'), after.toString('base64')]);
    expect(diff).toBeGreaterThan(1000);
    await page.reload();
    await expect(page.locator('select[data-stage-variant="lighting"]')).toHaveValue('nightNeon');
});

test('bounded volume selects the Three node renderer on direct navigation', async ({ page }) => {
    await page.goto('/?viewer=needle&background=light&file=/test-fixtures/coverage/materialx/ember-torus.usda');
    await page.waitForURL(url => url.searchParams.get('viewer') === 'three' && url.searchParams.get('render') === 'nodes');
    await page.waitForFunction(() => !!(window as any).usdHydra, { timeout: 120_000 });
    const result = await page.evaluate(async () => {
        const w = window as any;
        await w.usdHydra.materialsReady();
        const materials: string[] = [];
        w.usdRoot.traverse((object: any) => { for (const m of [object.material].flat()) if (m) materials.push(m.type); });
        return { nodeRenderer: w.renderer.isWebGPURenderer, materials, diagnostics: w.usdHydra.diagnostics() };
    });
    expect(result.nodeRenderer).toBe(true);
    expect(result.materials.some(type => /VolumeNodeMaterial/.test(type))).toBe(true);
    expect(result.diagnostics.materialXCreateFailures).toBe(0);
    await stageReady(page);
    await expect.poll(() => screenshotPixel(page.locator('canvas.usd-viewer-three-canvas'), [5, 5])).toEqual([255, 255, 255, 255]);
    await page.waitForTimeout(500);
    const screenshot = await page.locator('canvas.usd-viewer-three-canvas').screenshot({path:'.cache/coverage-validation/vdb-public/materialx-ember.png'});
    const opaqueLighting = await page.evaluate(async base64 => {
        const w = window as any;
        const plinth = w.usdRoot.getObjectByName('Plinth');
        const sample = plinth.localToWorld(plinth.position.clone().set(0, 0.06, 0.7)).project(w.camera);
        const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
        const canvas = document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
        const ctx=canvas.getContext('2d')!; ctx.drawImage(image,0,0);
        const x=Math.round((sample.x+1)*image.width/2), y=Math.round((1-sample.y)*image.height/2);
        const pixels=ctx.getImageData(x-2,y-2,5,5).data;
        const rgb=[0,0,0]; for(let i=0;i<pixels.length;i+=4) for(let c=0;c<3;c++) rgb[c]+=pixels[i+c]/25;
        const domes: any[]=[]; w.usdRoot.traverse((o:any)=>{if(o.userData?.usdTypeName==='DomeLight') domes.push({type:o.type,isLight:!!o.isLight,path:o.userData.usdPath});});
        return {rgb,domes,environment:!!w.scene.environment,material:plinth.material.type};
    }, screenshot.toString('base64'));
    expect(opaqueLighting.material).toBe('MeshPhysicalNodeMaterial');
    expect(opaqueLighting.environment).toBe(true);
    expect(opaqueLighting.domes.length).toBeGreaterThan(0);
    expect(opaqueLighting.domes.every(dome=>dome.type==='Group'&&!dome.isLight&&dome.path)).toBe(true);
    // A zero-position HemisphereLight poisoned node-renderer irradiance with NaN,
    // turning this opaque surface black while the volume still rendered.
    expect(Math.min(...opaqueLighting.rgb)).toBeGreaterThan(15);
    expect(Math.max(...opaqueLighting.rgb)).toBeGreaterThan(30);
});

test('gallery keeps the node renderer when leaving bounded volumes', async ({ page }) => {
    await page.goto('/?viewer=needle');
    await openSamples(page);
    await selectExampleFolder(page,'needle');
    await page.locator('[data-sample-group="needle:MaterialX%20Volumes"]').click();
    await page.locator('.gallery-card[data-name="Ember torus"]').click();
    await page.waitForURL(url => url.searchParams.get('viewer') === 'three' && url.searchParams.get('render') === 'nodes');
    await page.waitForFunction(() => !!(window as any).usdHydra, { timeout: 120_000 });
    await openSamples(page);
    await selectExampleFolder(page,'needle');
    await page.locator('[data-sample-group="needle:Composition"]').click();
    await page.locator('.gallery-card[data-name="External reference"]').click();
    await page.waitForURL(url => url.searchParams.get('file')?.includes('external-reference'));
    await page.waitForFunction(() => !!(window as any).usdHydra && (window as any).renderer.isWebGPURenderer, { timeout: 120_000 });
});

test('Needle lighting fixtures do not inherit the host environment', async ({ page }) => {
    await page.goto('/?viewer=needle&file=/test-fixtures/coverage/lighting-mdl/studio-variants.usda');
    await page.waitForFunction(() => !!(window as any).usdHydra && !!(window as any).needleEngineContext, null, { timeout: 120_000 });
    expect(await page.evaluate(() => (window as any).needleEngineContext.scene.environment === null)).toBe(true);
    const intensity = await page.evaluate(() => {
        let max=0; (window as any).needleEngineContext.scene.traverse((o:any) => { if(o.isLight && o.userData?.usdKind==='sprim') max=Math.max(max,o.intensity); }); return max;
    });
    expect(intensity).toBeGreaterThan(10);
});

for (const viewer of ['three', 'needle']) {
    test(`${viewer} preserves authored dome environments across variants`, async ({ page }) => {
        await page.goto(`/?viewer=${viewer}&file=/test-fixtures/coverage/lighting-mdl/hdr-variants.usda`);
        await page.waitForFunction(() => !!(window as any).usdHydra && !!(window as any).usdStage, null, { timeout: 120_000 });
        await page.waitForFunction(viewer => !!(viewer === 'needle' ? (window as any).needleEngineContext?.scene : (window as any).scene)?.environment, viewer);
        const initial = await page.evaluate(viewer => (viewer === 'needle' ? (window as any).needleEngineContext.scene : (window as any).scene).environment.uuid, viewer);
        // Domes carry a fixed basis from USD's lat-long orientation to three's, so compare the
        // rotated variant with the unrotated one.
        const unrotatedY = await page.evaluate(viewer => (viewer === 'needle' ? (window as any).needleEngineContext.scene : (window as any).scene).environmentRotation.y, viewer);
        await page.evaluate(() => (window as any).usdWorkbench.openPanel('properties'));
    const selection = page.locator('select[data-stage-variant="environment"]');
        await selection.selectOption('night');
        await page.waitForFunction(({viewer, initial}) => (viewer === 'needle' ? (window as any).needleEngineContext.scene : (window as any).scene).environment?.uuid !== initial, {viewer,initial});
        await expect(selection).toHaveValue('night');
        await selection.selectOption('dayRotated');
        await page.waitForFunction(({viewer, unrotatedY}) => {
            const turn = (viewer === 'needle' ? (window as any).needleEngineContext.scene : (window as any).scene).environmentRotation.y - unrotatedY;
            return Math.abs(((turn - Math.PI / 2) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) < 0.01;
        }, {viewer, unrotatedY});
        await expect(selection).toHaveValue('dayRotated');
    });
}

for (const name of ['volume-density', 'volume-density-heat', 'volume-sequence', 'volume-transformed']) {
    test(`renders the ${name} VDB fixture through the public node renderer`, async ({ page }) => {
        const unsafeInvalidations: string[] = [];
        page.on('console', message => { if (message.text().includes('Unsafe scene index invalidation')) unsafeInvalidations.push(message.text()); });
        await page.setViewportSize({width:640,height:480});
        await page.goto(`/?viewer=needle&background=light&file=/test-fixtures/coverage/advanced/${name}.usda`);
        await page.waitForURL(url => url.searchParams.get('viewer') === 'three' && url.searchParams.get('render') === 'nodes');
        await page.waitForFunction(() => !!(window as any).usdHydra, null, { timeout: 120_000 });
        await page.evaluate(async () => { const w=window as any; w.usdHydra.setPlaying(false); await w.usdHydra.setTime(1); await w.usdHydra.materialsReady(); });
        await page.waitForFunction(() => {let found=false;(window as any).usdRoot.traverse((o:any)=>{if(o.userData?.usdVolumeFields?.length) found=true});return found}, null, {timeout:120_000});
        const scene = await page.evaluate(() => {const w=window as any;let fields:any[]=[];let transform:number[]=[];w.usdRoot.updateMatrixWorld(true);w.usdRoot.traverse((o:any)=>{if(o.userData?.usdVolumeFields?.length){fields=o.userData.usdVolumeFields;transform=o.matrixWorld.toArray()}});return {node:w.renderer.isWebGPURenderer,fields,transform}});
        expect(scene.node).toBe(true);
        await stageReady(page);
        await expect.poll(() => screenshotPixel(page.locator('canvas.usd-viewer-three-canvas'), [5, 5])).toEqual([255, 255, 255, 255]);
        expect(scene.fields.some(f=>f.name==='density' && f.dimensions.every((n:number)=>n>0))).toBe(true);
        if(name==='volume-density-heat') expect(scene.fields.some(f=>f.name==='heat')).toBe(true);
        if(name==='volume-transformed') expect(scene.transform[12]).toBeCloseTo(1);
        // Element screenshots include DOM overlays. Keep toolbar text out of the
        // scene-pixel assertions, especially at this deliberately small viewport.
        await page.locator('#top-center, #render-mode-controls, #usd-suite, .usd-timeline').evaluateAll(elements => { for (const element of elements) (element as HTMLElement).style.visibility = 'hidden'; });
        await page.waitForTimeout(500);
        const filled=await page.locator('canvas.usd-viewer-three-canvas').screenshot({path:`.cache/coverage-validation/vdb-public/${name}-filled.png`});
        const foreground = await page.evaluate(async encoded => {
            const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+encoded)).blob());
            const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
            const context=canvas.getContext('2d')!;context.drawImage(image,0,0);const data=context.getImageData(0,0,image.width,image.height).data;
            const corner=((image.height-1)*image.width+image.width-1)*4;let count=0, black=0;
            for(let y=Math.floor(image.height*.28);y<image.height*.85;y++)for(let x=Math.floor(image.width*.15);x<image.width*.85;x++){
                const i=(y*image.width+x)*4;if(Math.abs(data[i]-data[corner])+Math.abs(data[i+1]-data[corner+1])+Math.abs(data[i+2]-data[corner+2])>12)count++;
                if(y>image.height*.4 && y<image.height*.8 && data[i]<30 && data[i+1]<30 && data[i+2]<30) black++;
            } return {count,black};
        },filled.toString('base64'));
        expect(foreground.count).toBeGreaterThan(150);
        expect(foreground.black).toBeLessThan(20);
        if(name==='volume-sequence') {
            await page.evaluate(async()=>{await (window as any).usdHydra.setTime(24)});
            await page.waitForFunction(()=>{let empty=false;(window as any).usdRoot.traverse((o:any)=>{if(o.userData?.usdVolumeEmpty)empty=true});return empty},null,{timeout:120_000});
            await page.waitForTimeout(300); const empty=await page.locator('canvas.usd-viewer-three-canvas').screenshot({path:'.cache/coverage-validation/vdb-public/sequence-empty.png'});
            const changedPixels = async (left: Buffer, right: Buffer) => page.evaluate(async ([a,b]) => {
                const decode = async (v:string) => { const im=await createImageBitmap(await (await fetch('data:image/png;base64,'+v)).blob()); const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const ctx=c.getContext('2d')!;ctx.drawImage(im,0,0);return {data:ctx.getImageData(0,0,im.width,im.height).data,width:im.width,height:im.height};};
                const x=await decode(a),y=await decode(b);let count=0;
                for(let j=Math.floor(x.height*.3);j<x.height*.52;j++)for(let i=Math.floor(x.width*.28);i<x.width*.72;i++){const n=(j*x.width+i)*4;if(Math.abs(x.data[n]-y.data[n])+Math.abs(x.data[n+1]-y.data[n+1])+Math.abs(x.data[n+2]-y.data[n+2])>18)count++;}return count;
            },[left.toString('base64'),right.toString('base64')]);
            expect(await changedPixels(filled,empty)).toBeGreaterThan(100);
            await page.evaluate(async()=>{await (window as any).usdHydra.setTime(48)});
            await page.waitForFunction(()=>{let found=false;(window as any).usdRoot.traverse((o:any)=>{if(o.userData?.usdVolumeFields?.length)found=true});return found},null,{timeout:120_000});
            await page.waitForTimeout(300);const restored=await page.locator('canvas.usd-viewer-three-canvas').screenshot({path:'.cache/coverage-validation/vdb-public/sequence-restored.png'});
            expect(await changedPixels(restored,empty)).toBeGreaterThan(100);
        }
        expect(unsafeInvalidations).toEqual([]);
    });
}

for (const viewer of ['three','needle']) {
    test(`uses the subdivision fixture's high complexity in ${viewer}`, async ({ page }) => {
        await page.goto(`/?viewer=${viewer}&file=/test-fixtures/coverage/core/subdivision-catmullclark.usda`);
        await page.waitForFunction(() => !!(window as any).usdHydra, null, {timeout:120_000});
        expect(await page.evaluate(() => (window as any).usdHydra.driver.GetComplexity())).toBeCloseTo(1.2);
        expect(await page.evaluate(() => (window as any).usdHydra.driver.GetRefineLevelFallback())).toBeGreaterThan(0);
    });
}
test('an explicit complexity URL overrides the subdivision fixture default', async ({ page }) => {
    await page.goto('/?viewer=three&complexity=low&file=/test-fixtures/coverage/core/subdivision-catmullclark.usda');
    await page.waitForFunction(() => !!(window as any).usdHydra, null, {timeout:120_000});
    expect(await page.evaluate(() => (window as any).usdHydra.driver.GetComplexity())).toBeCloseTo(1);
});
