import {type Page} from '@playwright/test';
import {expect, imageDifference, test} from './test';
import {openSamples, selectExampleFolder, stageReady} from './workbench-menus';

async function seek(page: Page, time: number) {
    await page.evaluate(async time => {
        const viewer = window as any;
        viewer.usdHydra.setPlaying(false);
        await viewer.usdHydra.setTime(time);
        await viewer.usdHydra.materialsReady();
        viewer.renderUsdFrame();
        await viewer.renderer.backend.device.queue.onSubmittedWorkDone();
    }, time);
}

test('direct, collection, and face-subset bindings share an animated finish', async ({page}) => {
    await page.goto('/?viewer=needle&waitForMaterials=1');
    await openSamples(page);
    await selectExampleFolder(page, 'needle');
    await page.locator('#needle-group-tree [data-sample-group="needle:Animated%20Materials"]').click();
    const card = page.locator('#gallery-grid [data-name="Shared animated finish"]');
    await expect.poll(() => card.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await card.click();
    await expect(page).toHaveURL(url => url.searchParams.get('viewer') === 'three' && url.searchParams.get('file')?.endsWith('shade_animated_finish.usda') === true);
    await stageReady(page);
    expect(await page.evaluate(() => (window as any).renderer.isWebGPURenderer)).toBe(true);

    const finishes = () => page.evaluate(() => {
        const swatches: Record<string, any[]> = {};
        (window as any).usdHydra.scene.traverseVisible((object: any) => {
            const name = object.userData.usdPath?.split('/').pop();
            if (!object.isMesh || !['Artifact', 'Collection', 'Partition', 'PreviewOnly'].includes(name)) return;
            const materials = Array.isArray(object.material)
                ? [...new Set(object.geometry.groups.map((group: any) => object.material[group.materialIndex]))]
                : [object.material];
            swatches[name] = materials.map((material: any) => {
                let tint = material.color?.toArray(), roughness = material.roughness;
                material.colorNode?.traverse((node: any) => {
                    if (node.isUniformNode && node.name.endsWith('_base_color')) tint = node.value.toArray();
                });
                material.roughnessNode?.traverse((node: any) => {
                    if (node.isUniformNode && node.name.endsWith('_specular_roughness')) roughness = node.value;
                });
                return {name: material.name, uuid: material.uuid, version: material.version, tint, roughness};
            });
        });
        return swatches;
    });

    await seek(page, 1);
    const start = await finishes();
    expect(Object.keys(start).sort()).toEqual(['Artifact', 'Collection', 'Partition', 'PreviewOnly']);
    expect(start.Partition.map(material => material.name).sort()).toEqual(['Feature', 'Slate']);
    const canvas = page.locator('canvas.usd-viewer-three-canvas').first();
    const amber = await canvas.screenshot();
    for (const [time, tint, roughness] of [
        [1, [.82, .16, .035], .18],
        [13, [.4225, .32, .3875], .405],
        [25, [.025, .48, .74], .63],
        [49, [.82, .16, .035], .18],
    ] as const) {
        await seek(page, time);
        const current = await finishes();
        for (const name of ['Artifact', 'Collection', 'Partition', 'PreviewOnly']) {
            const animated = current[name].find(material => material.name === (name === 'PreviewOnly' ? 'PreviewOnly' : 'Feature'));
            expect(animated?.tint).toEqual(tint.map(value => expect.closeTo(value, 5)));
            expect(animated?.roughness).toBeCloseTo(roughness, 5);
            if (name !== 'PreviewOnly') {
                const original = start[name].find(material => material.name === 'Feature');
                expect(animated).toMatchObject({uuid: original.uuid, version: original.version});
            }
        }
        expect(current.Partition.find(material => material.name === 'Slate')).toEqual(start.Partition.find(material => material.name === 'Slate'));
        if (time === 25) expect(await imageDifference(page, amber, await canvas.screenshot())).toBeGreaterThan(2000);
    }
});

test('opaque, cutout, and blended variants preserve animated interface values', async ({app}) => {
    const {page, load} = await app('viewer=three&render=beauty&waitForMaterials=1');
    await load('/test-fixtures/coverage/shading/shade_opacity_variants.usda');
    const state = () => page.evaluate(() => {
        const viewer = window as any;
        let panel;
        viewer.usdHydra.scene.traverseVisible((object: any) => {
            if (!object.isMesh || object.userData.usdPath !== '/World/Display/Artifact') return;
            const material = object.material;
            panel = {time:viewer.usdHydra.getTime(), uuid:material.uuid, alphaTest:material.alphaTest,
                transparent:material.transparent, textured:!!material.alphaMap, tint:material.color.toArray(), roughness:material.roughness};
        });
        return panel;
    });
    const select = (mode: string) => page.evaluate(async mode => {
        const scenePath = '/usd/scene/index.js';
        const {setVariant} = await import(scenePath);
        const viewer = window as any;
        await setVariant(viewer.usdHydra, '/World/Looks/Feature', 'opacityMode', mode);
        await viewer.usdHydra.materialsReady();
        viewer.renderUsdFrame();
        await viewer.renderer.backend.device.queue.onSubmittedWorkDone();
    }, mode);

    await seek(page, 25);
    const canvas = page.locator('canvas.usd-viewer-three-canvas').first();
    let previous;
    let previousImage: Buffer | undefined;
    for (const [mode, alphaTest, transparent, textured] of [
        ['Opaque', 0, false, false],
        ['Cutout', .5, false, true],
        ['Blend', 0, true, true],
    ] as const) {
        await select(mode);
        const current = await state();
        expect(current).toMatchObject({time:25, alphaTest, transparent, textured,
            tint:[.025, .48, .74].map(value => expect.closeTo(value, 5)), roughness:expect.closeTo(.63, 5)});
        const image = await canvas.screenshot();
        if (previousImage) {
            expect(current?.uuid).not.toBe(previous?.uuid);
            expect(await imageDifference(page, previousImage, image)).toBeGreaterThan(1000);
        }
        previous = current;
        previousImage = image;
    }
    await seek(page, 49);
    expect(await state()).toMatchObject({time:49, alphaTest:0, transparent:true, textured:true,
        tint:[.82, .16, .035].map(value => expect.closeTo(value, 5)), roughness:expect.closeTo(.18, 5)});
    await select('Opaque');
    expect(await state()).toMatchObject({time:49, alphaTest:0, transparent:false, textured:false});
});
