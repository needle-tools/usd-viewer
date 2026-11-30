import {test, expect, type Page} from './test';
import {openFiles, stageReady} from './workbench-menus';

const folder = '/test-fixtures/coverage/usd-lessons/signal-lantern/';
const sample = (name:string) => '/?viewer=three&render=basic&assetCache=0&file=' + encodeURIComponent(folder + name);
const hasPrim = (page:Page, path:string) => page.evaluate(path => {
  const prim = (window as any).usdStage.GetPrimAtPath(path);
  try { return prim.IsValid(); } finally { prim.delete(); }
}, path);

test('Files appears during composition and opening the weaker root requests its newly visible reference', async ({page}) => {
  const requests:string[] = [];
  let permit!:() => void;
  const gate = new Promise<void>(resolve => { permit = resolve; });
  await page.context().route('**/signal-lantern/*.usda', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    requests.push(name);
    if (name === 'fins.usda') await gate;
    await route.continue();
  });
  await page.goto(sample('signal.usda'), {waitUntil:'domcontentloaded'});
  try {
    await openFiles(page);
    await expect(page.locator('.usd-code-files [title="signal.usda"]')).toBeVisible();
    await expect.poll(()=>requests).toContain('fins.usda');
    await expect(page.locator('#loading-overlay')).toBeVisible();
  } finally { permit(); }
  await stageReady(page);
  expect(await hasPrim(page, '/Lantern/Insert/AmberFin0')).toBe(true);
  expect(requests).not.toContain('beacon.usda');
  await openFiles(page);
  await page.evaluate(()=>(window as any).usdWorkbench.dock.getPanel('code').api.maximize());
  const original = page.getByRole('treeitem',{name:'lantern.usda',exact:true});
  await original.hover();
  await original.getByRole('button',{name:'Open lantern.usda as stage root'}).click();
  await expect.poll(()=>new URL(page.url()).searchParams.get('file')).toMatch(/lantern\.usda$/);
  await stageReady(page);
  expect(await hasPrim(page, '/Lantern/Insert/SeaGlass')).toBe(true);
  expect(requests).toContain('beacon.usda');
  await openFiles(page);
  const fins = page.getByRole('treeitem',{name:'fins.usda',exact:true});
  await expect(fins).toBeAttached();
  await expect(fins).not.toHaveAttribute('aria-description','Loaded in stage');
  await page.goBack();
  await stageReady(page);
  expect(await hasPrim(page, '/Lantern/Insert/AmberFin0')).toBe(true);
});

test('the payload is first requested when the fitted variant is selected', async ({page}) => {
  const requests:string[] = [];
  page.context().on('request', request => requests.push(new URL(request.url()).pathname));
  await page.goto(sample('service.usda'));
  await stageReady(page);
  expect(await hasPrim(page, '/Lantern/Insert/SeaGlass')).toBe(false);
  expect(requests).not.toContain(folder + 'beacon.usda');
  await page.locator('select[data-stage-variant="service"]').selectOption('fitted');
  await expect.poll(()=>hasPrim(page, '/Lantern/Insert/SeaGlass')).toBe(true);
  expect(requests).toContain(folder + 'beacon.usda');
});
