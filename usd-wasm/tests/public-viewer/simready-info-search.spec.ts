import {expect,test} from './test';
import {openSamples,selectExampleFolder,stageReady} from './workbench-menus';

test('AGIBOT folder search and Info use shared controls and authored metadata',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/?workspace=studio&viewer=three&render=basic&collection='+encodeURIComponent('https://huggingface.co/datasets/agibot-assets/simready-assets'));await openSamples(page);await selectExampleFolder(page,'collection:'+encodeURIComponent('https://huggingface.co/datasets/agibot-assets/simready-assets'));
 await page.getByRole('searchbox',{name:'Search examples'}).fill('g2_swiftpicker');
 const card=page.locator('.gallery-card:visible').filter({hasText:'g2 swiftpicker'});
 await expect(card).toHaveCount(1,{timeout:25000});await expect(card.locator('img')).toBeVisible();
 await expect.poll(()=>card.locator('img').evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThan(0);
 await page.screenshot({path:info.outputPath('swiftpicker-search.png')});
 await card.click();await stageReady(page);await page.evaluate(()=>(window as any).usdWorkbench.openPanel('properties'));
 const section=page.locator('.usd-asset-info');await section.locator(':scope > summary').click();
 const value=(label:string)=>section.locator('.property-row-head').filter({has:page.locator('label').filter({hasText:new RegExp('^'+label+'$')})}).locator('output');
 await expect(value('SimReady profile')).toHaveText('Robot-Body');await expect(value('Moving parts')).toHaveText('42');await expect(value('Independent joints')).toHaveText('32');
 await expect(value('Mass')).toHaveText('164.784 kg');await expect(value('Dimensions')).toHaveText('0.756 × 2.311 × 1.795 m');
 await expect(value('Meshes')).not.toHaveText('0');await expect(value('Materials')).not.toHaveText('0');
 const toggle=page.locator('.usd-section-toggle');await expect(toggle).toHaveClass(/section-rail-group-summary/);
 await expect(section.getByRole('link',{name:'NVIDIA SimReady'})).toHaveClass(/header-tool-button/);
 const target=new URL((await section.getByRole('link',{name:'NVIDIA SimReady'}).getAttribute('href'))!);
 expect(target.searchParams.get('filter_url_regexp')).toContain('agibot-assets/simready-assets');
 for(const theme of ['dark','light']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  if(await toggle.getAttribute('aria-expanded')==='true')await toggle.click();
  await section.evaluate(el=>el.scrollTop=0);
  await expect(section.getByRole('link',{name:'NVIDIA SimReady'})).toHaveCSS('display','inline-flex');
  const styles=await page.evaluate(()=>[...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].filter(link=>/workbench\.css|brand\.css|viewer\/style\.css/.test(link.href)).map(link=>link.href));
  // Stylesheets are revalidated on every load instead of carrying a version in their URL.
  expect(styles).toHaveLength(3);
  for(const href of styles)expect((await page.request.head(href)).headers()['cache-control']).toBe('no-cache');
  await page.screenshot({path:info.outputPath(`swiftpicker-info-${theme}.png`)});
 }
 // The link opens NVIDIA's SimReady browser (a live third-party app the offline suite cannot
 // replay) filtered to this asset.
 expect(target.origin).toBe('https://nvidia-simready-central.hf.space');
 expect(new RegExp(target.searchParams.get('filter_url_regexp')!).test('https://huggingface.co/datasets/agibot-assets/simready-assets/resolve/main/g2_swiftpicker/simready_usd/g2_swiftpicker.usda')).toBe(true);
 await expect(section.getByRole('link',{name:'NVIDIA SimReady'})).toHaveAttribute('target','_blank');
 expect(errors).toEqual([]);
});

test('search in a Needle fixture folder searches the parent library', async ({page}) => {
 await page.goto('/?workspace=studio&viewer=three&render=basic');
 await openSamples(page);
 await selectExampleFolder(page, 'needle');
 await page.locator('[data-sample-group="needle:MaterialX%20Graphs"]').click();
 const grid = page.locator('#gallery-grid');
 await expect(grid).toHaveAttribute('data-example-group', 'needle:MaterialX%20Graphs');
 const materialCount = await grid.locator('.gallery-card').count();
 expect(materialCount).toBeGreaterThan(0);
 const search = page.getByRole('searchbox', {name: 'Search examples'});
 await search.fill('Shaped spotlight');
 await expect(grid.locator('.gallery-card[data-name="Shaped spotlight"]')).toBeVisible();
 await search.fill('');
 await expect(grid.locator('.gallery-card')).toHaveCount(materialCount);
 await expect(grid.locator('.gallery-card:visible')).toHaveCount(materialCount);
});
