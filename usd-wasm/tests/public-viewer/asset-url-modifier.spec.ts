import type {Page} from '@playwright/test';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {expect, test} from './test';
import {stageReady} from './workbench-menus';

async function configureRuntime(page: Page, runtime: string) {
    await page.route('**/viewer-startup.js*', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace('const runtimeOptions = {', `const runtimeOptions = {
          asyncRuntime: '${runtime}', urlModifier: window.testAssetUrlModifier,`);
        await route.fulfill({response, body});
    });
}

for (const runtime of ['jspi', 'asyncify']) test(`${runtime}: asset URL modifiers apply to composition and stay scoped to an export`, async ({page, context, baseURL}) => {
    const root = new URL('/asset-url-modifier/scene.usda', baseURL).href;
    const redirected = new URL('/asset-url-modifier/mapped/scene.usda', baseURL).href;
    const layer = new URL('dependency.usda', root).href;
    const asset = new URL('texture.bin', root).href;
    const requests: string[] = [];
    await context.route('**/asset-url-modifier/**', route => {
        const url = route.request().url();
        requests.push(url);
        if (url === redirected) return route.fulfill({contentType:'text/plain', body:`#usda 1.0
def Xform "Subject" (prepend references = @dependency.usda@</Subject>) {
    custom asset source = @texture.bin@
}
`});
        if (url === asset) return route.fulfill({body:'original'});
        return route.fulfill({status:404});
    });
    await page.addInitScript(({root, redirected, layer}) => {
        const requests: {url:string, context:unknown}[] = [];
        (window as any).assetModifierRequests = requests;
        (window as any).testAssetUrlModifier = async (url:string, context:unknown) => {
            requests.push({url, context});
            if (url === root) return redirected;
            if (url === layer) return new File(['#usda 1.0\ndef Xform "Subject" {\n def Cube "ComposedCube" {}\n}\n'], 'dependency.usda');
        };
    }, {root, redirected, layer});
    await configureRuntime(page, runtime);
    await page.goto('/?viewer=three&render=basic&assetCache=0&file=' + encodeURIComponent(root));
    await stageReady(page);
    const result = await page.evaluate(async () => {
        const handle = (window as any).usdHydra;
        const composed = await handle.readStage((stage:any) => {
            const prim = stage.GetPrimAtPath('/Subject/ComposedCube');
            try { return prim.IsValid(); } finally { prim.delete(); }
        });
        const original = await new Promise<string>((resolve, reject) => {
            Promise.resolve(handle.driver.getFile('texture.bin', (bytes:Uint8Array) =>
                resolve(new TextDecoder().decode(new Uint8Array(bytes))))).catch(reject);
        });
        const overrides: unknown[] = [];
        const replaced = await handle.exportUsdz({urlModifier: async (url:string, context:unknown) => {
            overrides.push({url, context});
            if (url.endsWith('/texture.bin')) return new TextEncoder().encode('replacement').buffer;
        }});
        const full = await handle.exportUsdz();
        return {composed, original, overrides, load: (window as any).assetModifierRequests,
            replaced: Array.from(replaced) as number[], full: Array.from(full) as number[]};
    });
    expect(result.composed).toBe(true);
    expect(result.original).toBe('original');
    expect(requests.filter(url => [root, redirected, layer, asset].includes(url))).toEqual([redirected, asset]);
    expect(result.load).toEqual(expect.arrayContaining([
        {url:root, context:{operation:'load', stageUrl:root, method:'GET'}},
        {url:layer, context:{operation:'load', stageUrl:root, method:'GET'}},
    ]));
    expect(result.overrides).toEqual([{url:asset, context:{operation:'export', stageUrl:root, method:'GET'}}]);
    function texture(bytes: number[]) {
        const files = unzipSync(new Uint8Array(bytes));
        expect(Object.keys(files).some(key => key.split('/').pop() === 'dependency.usda')).toBe(true);
        const name = Object.keys(files).find(key => key.split('/').pop() === 'texture.bin');
        expect(name).toBeTruthy();
        return new TextDecoder().decode(files[name!]);
    }
    expect(texture(result.replaced)).toBe('replacement');
    expect(texture(result.full)).toBe('original');
});

for (const runtime of ['jspi', 'asyncify']) test(`${runtime}: open a stage, layer and asset entirely from memory`, async ({page, context, baseURL}) => {
    const root = new URL('/asset-memory/scene.usda', baseURL).href;
    const layer = new URL('parts/model.usda', root).href;
    const asset = new URL('texture.bin', layer).href;
    const requests: string[] = [];
    await context.route('**/asset-memory/**', route => {
        requests.push(route.request().url());
        return route.abort();
    });
    await page.addInitScript(({root, layer, asset}) => {
        const sceneUrl = URL.createObjectURL(new Blob([`#usda 1.0
def Xform "Subject" (prepend references = @parts/model.usda@</Subject>) {}
`]));
        const layerBytes = new TextEncoder().encode(`#usda 1.0
def Xform "Subject" {
    def Cube "ComposedCube" {}
}
`).buffer;
        const texture = new Blob(['in memory']);
        const sources = new Map<string, string | ArrayBuffer | Blob>([
            [root, sceneUrl], [layer, layerBytes], [asset, texture],
        ]);
        (window as any).testAssetUrlModifier = async (url: string) => sources.get(url);
    }, {root, layer, asset});
    await configureRuntime(page, runtime);
    await page.goto('/?viewer=three&render=basic&assetCache=0&file=' + encodeURIComponent(root));
    await stageReady(page);
    const result = await page.evaluate(async () => {
        const handle = (window as any).usdHydra;
        const composed = await handle.readStage((stage: any) => {
            const prim = stage.GetPrimAtPath('/Subject/ComposedCube');
            try { return prim.IsValid(); } finally { prim.delete(); }
        });
        const readAsset = () => new Promise<string>((resolve, reject) => {
            Promise.resolve(handle.driver.getFile('parts/texture.bin', (bytes: Uint8Array) =>
                resolve(new TextDecoder().decode(new Uint8Array(bytes))))).catch(reject);
        });
        return [composed, await readAsset(), await readAsset()];
    });
    expect(result).toEqual([true, 'in memory', 'in memory']);
    expect(requests).toEqual([]);
});
