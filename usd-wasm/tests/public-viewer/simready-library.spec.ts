import {fileURLToPath} from 'node:url';
import {expect,test} from './test';
import {openSamples,selectExampleFolder,stageReady} from './workbench-menus';

test('SimReady Central lists publishers and opens a pinned asset in the viewer', async ({page, context}) => {
  const index = 'https://nvidia-simready-central.hf.space';
  const revision = 'a'.repeat(40);
  const robot = `https://huggingface.co/datasets/Publisher/robots/blob/${revision}/arm/simready_usd/Robot_Arm.usda`;
  const robotUsd = robot.replace('/blob/', '/resolve/');
  const box = `https://huggingface.co/datasets/nvidia/simready-assets/blob/${revision}/box/simready_usd/Box.usd`;
  const headers = {'access-control-allow-origin': '*'};
  const catalogueRequests: string[] = [];
  await context.route(`${index}/search?*`, route => {
    const url = new URL(route.request().url());
    const description = url.searchParams.get('description');
    const publisher = url.searchParams.get('filter_url_regexp');
    if (url.searchParams.get('limit') === '1') {
      const property = url.searchParams.get('filter_by_properties');
      const assets = property?.endsWith('Robotics-Prop') && (!description || publisher) ? [{url: box}]
        : property?.endsWith('Robot-Gripper') && !publisher ? [{url: robot}] : [];
      return route.fulfill({json: assets, headers: {...headers,
        'access-control-expose-headers': 'X-Paginable-Total', 'X-Paginable-Total': String(assets.length)}});
    }
    catalogueRequests.push(url.href);
    return route.fulfill({json: publisher ? [{url: box}] : description ? [{url: robot}] : [{url: robot}, {url: box}], headers});
  });
  await context.route(`${index}/images?*`, route => route.fulfill({
    path: fileURLToPath(new URL('../fixtures/materialx/textures/checker.png', import.meta.url)), headers,
  }));
  await context.route(robotUsd, route => route.fulfill({
    body: '#usda 1.0\ndef Cube "PublisherAsset" {}\n', headers,
  }));

  await page.goto('/?viewer=three&workspace=studio&assetCache=0');
  await openSamples(page);
  await expect(page.locator('[data-sample-group="simready"]')).toHaveCount(0);
  expect(catalogueRequests).toEqual([]);
  await selectExampleFolder(page, 'simready-central');
  await expect(page.locator('#gallery-grid .gallery-card')).toHaveCount(2);
  await expect(page.locator('#examples-source')).toHaveAttribute('href', index + '/');
  await expect(page.locator('[data-sample-group="simready-central"] small')).toHaveText('2');
  await expect(page.getByRole('combobox', {name: 'Publisher', exact: true})).toHaveCount(0);
  const gripper = page.locator('#simready-central-profile option[value="Robot-Gripper"]');
  await expect(gripper).toHaveText('Robot-Gripper (1)');
  await expect(gripper).toBeEnabled();
  await page.locator('[data-sample-group="simready-central:NVIDIA"]').click();
  await expect(page.locator('#gallery-grid .gallery-card')).toHaveCount(1);
  await expect(page.locator('#gallery-grid .gallery-card')).toContainText('Box');
  await expect(gripper).toHaveText('Robot-Gripper (0)');
  await expect(gripper).toBeDisabled();
  expect(catalogueRequests).toHaveLength(1);
  await page.getByRole('searchbox', {name: 'Search examples'}).fill('pick up a washer');
  await expect(page.locator('#gallery-grid')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#gallery-grid .gallery-card')).toHaveCount(1);
  await expect(page.locator('#gallery-grid .gallery-card')).toContainText('Box');
  expect(new URL(catalogueRequests[1]).searchParams.get('filter_url_regexp')).toBe('.*/datasets/nvidia/.*');
  await selectExampleFolder(page, 'simready-central');
  await expect(gripper).toHaveText('Robot-Gripper (1)');
  await expect(gripper).toBeEnabled();
  await expect(page.locator('#simready-central-profile option[value="Robotics-Prop"]')).toHaveText('Robotics-Prop (0)');
  const card = page.locator('#gallery-grid .gallery-card:visible');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Robot Arm');
  const img = card.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await card.click();
  await stageReady(page);
  await expect.poll(() => new URL(page.url()).searchParams.get('file')).toBe(robotUsd);
  await expect(page.locator('#examples-source')).toHaveAttribute('href', robot);
  expect(catalogueRequests).toHaveLength(3);
  expect(new URL(catalogueRequests[2]).searchParams.get('filter_url_regexp')).toBeNull();
});

test('SimReady Central keeps relevance order, filters and pages results, and ignores stale searches', async ({page, context}) => {
  const index = 'https://nvidia-simready-central.hf.space';
  const revision = 'a'.repeat(40);
  const source = (publisher: string, name: string) => ({
    url: `https://huggingface.co/datasets/${publisher}/robots/blob/${revision}/${name}.usda`,
  });
  const zeta = source('Publisher', 'Zeta');
  const alpha = source('Publisher', 'Alpha');
  const beta = source('Publisher', 'Beta');
  const box = source('nvidia', 'Box');
  const headers = {'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-Next-Cursor'};
  let releaseSlow!: () => void;
  const slow = new Promise<void>(resolve => { releaseSlow = resolve; });
  await context.route(`${index}/search?*`, async route => {
    const params = new URL(route.request().url()).searchParams;
    const description = params.get('description');
    if (params.get('limit') === '1') return route.fulfill({json: [zeta], headers});
    if (description === 'slow search') {
      await slow;
      await route.fulfill({json: [box], headers}).catch(() => {});
      return;
    }
    if (description === 'no match') return route.fulfill({json: [], headers});
    if (description === 'Alpha') return route.fulfill({status: 503, headers});
    if (params.get('cursor') === 'more') return route.fulfill({json: [alpha, beta], headers});
    if (params.get('filter_by_properties')) {
      expect(params.get('filter_url_regexp')).toBe('.*/datasets/Publisher/.*');
      expect(params.get('filter_by_properties')).toBe('simready_metadata_validation__profile=Robot-Gripper');
      return route.fulfill({json: [zeta, alpha], headers: {...headers, 'X-Next-Cursor': 'more'}});
    }
    if (params.get('filter_url_regexp')) return route.fulfill({json: [zeta, alpha, beta], headers});
    return route.fulfill({json: description ? [zeta, alpha] : [alpha, beta, box, zeta], headers});
  });
  await context.route(`${index}/images?*`, route => route.fulfill({status: 404, headers}));

  await page.goto('/?viewer=three&workspace=studio&assetCache=0');
  await openSamples(page);
  await selectExampleFolder(page, 'simready-central');
  const search = page.getByRole('searchbox', {name: 'Search examples'});
  const names = page.locator('#gallery-grid .gallery-card:visible .gallery-name');
  try {
    const started = page.waitForRequest(request => {
      const params = new URL(request.url()).searchParams;
      return params.get('description') === 'slow search' && params.get('limit') === '48';
    });
    await search.fill('slow search');
    await started;
    await search.fill('pick up a washer');
    await expect(names).toHaveText(['Zeta', 'Alpha']);
    releaseSlow();

    await page.locator('[data-sample-group="simready-central:Publisher"]').click();
    await expect(page.locator('[data-sample-group="simready-central:Publisher"]')).toHaveClass(/active/);
    await page.getByRole('combobox', {name: 'SimReady profile'}).selectOption('Robot-Gripper');
    const more = page.getByRole('button', {name: 'Load more', exact: true});
    await expect(more).toBeVisible();
    await more.click();
    await expect(names).toHaveText(['Zeta', 'Alpha', 'Beta']);
    await expect(more).toBeHidden();

    await search.fill('no match');
    await expect(page.locator('#gallery-status')).toHaveText('No matching examples');
    await expect(names).toHaveCount(0);
    await search.fill('');
    await expect(names).toHaveText(['Zeta', 'Alpha']);
    await page.getByRole('combobox', {name: 'SimReady profile'}).selectOption('');
    await selectExampleFolder(page, 'simready-central');
    await expect(page.locator('[data-sample-group="simready-central"]')).toHaveClass(/active/);
    await search.fill('Alpha');
    await expect(page.locator('#gallery-status')).toHaveText('USD Search unavailable. Showing name matches.');
    await expect(names).toHaveText(['Alpha']);
    await page.setViewportSize({width: 320, height: 680});
    const filters = page.locator('#simready-central-filters');
    await expect(filters).toBeVisible();
    expect(await filters.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await selectExampleFolder(page, 'needle');
    await expect(search).toHaveValue('');
    await expect(page.getByRole('combobox', {name: 'SimReady profile'})).toBeHidden();
  } finally { releaseSlow(); }
});

test('the retired SimReady folder restores to SimReady Central', async ({page, context}) => {
  const requests: string[] = [];
  context.on('request', request => requests.push(request.url()));
  await page.addInitScript(() => {
    if (!localStorage.getItem('needle-usd-sample-picker-v1')) {
      localStorage.setItem('needle-usd-sample-picker-v1', JSON.stringify({group: 'simready:Kitchenware'}));
    }
  });
  await context.route('https://nvidia-simready-central.hf.space/search?*', route => route.fulfill({
    json: [{url: `https://huggingface.co/datasets/nvidia/simready-assets/blob/${'a'.repeat(40)}/spoon/simready_usd/spoon.usda`}],
    headers: {'access-control-allow-origin': '*'},
  }));
  await context.route('https://nvidia-simready-central.hf.space/images?*', route => route.fulfill({status: 404}));
  await page.goto('/?viewer=three&workspace=studio');
  await openSamples(page);
  const grid = page.locator('#gallery-grid');
  await expect(grid).toHaveAttribute('data-example-group', 'simready-central');
  await expect(grid.locator('.gallery-card')).toHaveCount(1);
  expect(requests.some(url => /\/data\/(nvidia-simready|usd-samples)\.json/.test(url))).toBe(false);
  expect(requests.some(request => {
    const url = new URL(request);
    return url.hostname === 'huggingface.co' && /\.usd[acz]?$/.test(url.pathname);
  })).toBe(false);
  const folder = page.locator('details[data-library="simready-central"]');
  if (await folder.getAttribute('open') === null) await folder.locator(':scope > summary').click();
  await page.locator('[data-sample-group="simready-central:NVIDIA"]').click();
  await expect(grid).toHaveAttribute('data-example-group', 'simready-central:NVIDIA');
  await page.reload();
  await openSamples(page);
  await expect(grid).toHaveAttribute('data-example-group', 'simready-central:NVIDIA');
  await page.setViewportSize({width: 320, height: 700});
  const footer = page.locator('.usd-examples-footer');
  await expect(footer).toBeVisible();
  expect(await footer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

for(const [viewer,asset] of [['three','kitchenware_spoon_b01'],['needle','kitchenware_spoon_b01'],['three','box_corrugated_brown_b20']])test(`${viewer}: SimReady ${asset} loads remote composition and geometry`,async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const requests:string[]=[];page.context().on('request',request=>requests.push(request.url()));
  const revision = '4763fbfaa4f8e97658e68b57d01b4c86659e08b5';
  const source = `https://huggingface.co/datasets/nvidia/simready-assets/blob/${revision}/${asset}/simready_usd/sm_${asset}_01.usd`;
  await page.context().route('https://nvidia-simready-central.hf.space/search?*', route => route.fulfill({
    json: [{url: source}], headers: {'access-control-allow-origin': '*'},
  }));
  await page.context().route('https://nvidia-simready-central.hf.space/images?*', route => route.fulfill({status: 404}));
  await page.goto(`/?viewer=${viewer}&workspace=studio&assetCache=0`);
  await openSamples(page);await selectExampleFolder(page,'simready-central');
  await page.locator('.gallery-card:visible').click();await stageReady(page);
  await expect(page.locator('#examples-source')).toHaveAttribute('href',new RegExp(`/blob/[a-f0-9]{40}/${asset}/simready_usd/`));
  const meshes=await page.evaluate(()=>{
    let meshes=0;(window as any).usdHydra.scene.traverse((object:any)=>{if(object.isMesh && object.geometry?.attributes.position?.count)meshes++;});return meshes;
  });
  expect(meshes).toBeGreaterThan(0);
  expect(requests.some(url=>url.includes(`${asset}/simready_usd/payloads/`))).toBe(true);
  if(asset.startsWith('box_'))expect(requests.some(url=>url.includes(`${asset}/simready_usd/Textures/`))).toBe(true);
  await expect.poll(async()=>{
    const shot=await page.locator('#usd-viewport').screenshot();
    return page.evaluate(async data=>{
      const image=await createImageBitmap(await(await fetch('data:image/png;base64,'+data)).blob());
      const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
      const context=canvas.getContext('2d')!;context.drawImage(image,0,0,64,64);
      const pixels=context.getImageData(0,0,64,64).data;const colors=new Set();
      for(let i=0;i<pixels.length;i+=4)colors.add(`${pixels[i]>>4},${pixels[i+1]>>4},${pixels[i+2]>>4}`);
      return colors.size;
    },shot.toString('base64'));
  },{timeout:15000}).toBeGreaterThan(5);
  expect(errors).toEqual([]);await page.screenshot({path:info.outputPath(`simready-${asset}-${viewer}.png`)});
});
