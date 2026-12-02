import {test, expect} from './test';
import {openSettings, stageReady} from './workbench-menus';

test('SimReady starts with render purpose and keeps a manual choice across asset loads', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('needle-usd-render-settings', JSON.stringify({helpers: {guides: true}}));
  });
  const source = `https://huggingface.co/datasets/Publisher/robots/resolve/${'a'.repeat(40)}/simready_usd/`;
  await page.context().route(source + '*.usda', route => route.fulfill({
    contentType: 'text/plain',
    headers: {'access-control-allow-origin': '*'},
    body: `#usda 1.0
def Cube "RenderMesh" {
    uniform token purpose = "render"
}
def Sphere "ProxyMesh" {
    uniform token purpose = "proxy"
}
`,
  }));
  const load = async (viewer: string, file: string) => {
    await page.goto(`/?viewer=${viewer}&render=basic&file=${encodeURIComponent(file)}`);
    await stageReady(page);
  };
  const purpose = page.locator('.usd-header-tools').getByRole('combobox', {name: 'Purpose', exact: true});
  const included = () => page.evaluate(() => (window as any).usdHydra.includedPurposes);

  for (const file of ['/test-fixtures/simready/assembly.usda', source + 'first.usda']) {
    await load('three', file);
    await expect(purpose).toHaveValue('default,render');
    expect(await included()).toEqual(['default', 'render']);
  }
  await purpose.selectOption('default,proxy');
  await expect.poll(included).toEqual(['default', 'proxy']);
  await expect(purpose).toBeEnabled();

  await load('three', source + 'second.usda');
  await expect(purpose).toHaveValue('default,proxy');
  expect(await included()).toEqual(['default', 'proxy']);
  await load('needle', source + 'second.usda');
  await expect(purpose).toHaveValue('default,proxy');
  expect(await included()).toEqual(['default', 'proxy']);
});

for (const viewer of ['three','needle']) test(`${viewer}: purpose round trips restore the initial visible objects`, async ({page}, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`/?viewer=${viewer}&file=%2Ftest-fixtures%2Fapi%2Fexamples.js%23purpose&render=beauty`);
  await stageReady(page);
  const visible = () => page.evaluate(() => {
    const paths: string[] = [];
    (window as any).usdHydra.scene.traverseVisible((object: any) => {
      if (object.geometry?.attributes.position?.count && object.userData.usdPath) paths.push(object.userData.usdPath);
    });
    return paths.sort();
  });
  const initial = await visible();
  expect(initial).toContain('/World/RenderMesh'); expect(initial).not.toContain('/World/ProxyMesh');
  const toolbar = page.locator('.usd-header-tools').getByRole('combobox',{name:'Purpose',exact:true});
  const settings = page.locator('[data-usd-menu=view]').getByRole('combobox',{name:'Purpose',exact:true});
  await expect(toolbar).toHaveValue('default,render');
  for(let round = 0; round < 2; round++) {
    await toolbar.selectOption('proxy');
    await expect.poll(visible).toEqual(['/World/ProxyMesh']);
    await openSettings(page);
    await expect(settings).toHaveValue('proxy');
    await settings.selectOption('default,render');
    await expect.poll(visible).toEqual(initial);
    await expect(toolbar).toHaveValue('default,render');
    await page.keyboard.press('Escape');
  }
  await page.locator('#usd-viewport').screenshot({path:info.outputPath('purpose-restored.png')});
  expect(errors).toEqual([]);
});

