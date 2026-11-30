import {test, expect, type Page} from './test';
import {openAppMenu, stageReady, clearStage} from './workbench-menus';

const source = (animated: boolean) => `#usda 1.0
(
 upAxis = "Y"
 startTimeCode = 1
 endTimeCode = 48
)
def Xform "World" {
 def Cube "Cube" {
  double size = 1
  double3 xformOp:translate = (0, 0, 0)
  ${animated ? 'double3 xformOp:translate.timeSamples = {1:(0,0,0),48:(2,0,0)}' : ''}
  uniform token[] xformOpOrder = ["xformOp:translate"]
 }
}`;
async function load(page: Page, animated: boolean) {
  const previous = await page.evaluate(() => {
    const w = window as any; w.__previousTimelineStage = w.usdHydra?.driver;
    return !!w.__previousTimelineStage;
  });
  await page.locator('input[type=file]').setInputFiles({name: animated ? 'animated.usda' : 'static.usda', mimeType:'text/plain', buffer:Buffer.from(source(animated))});
  if(previous) await page.waitForFunction(() => {
    const w=window as any; return w.usdHydra?.driver && w.usdHydra.driver !== w.__previousTimelineStage;
  });
  await stageReady(page);
  await page.evaluate(() => (window as any).usdHydra.setPlaying(false));
}
const geometry = (page: Page) => page.evaluate(() => {
  const dock = (window as any).usdWorkbench.dock;
  return dock.toJSON();
});

for(const viewer of ['three', 'needle']) test(`${viewer}: file changes preserve chosen Timeline layout and closed state`, async ({page}, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width:1440,height:960});
  await page.goto(`/?viewer=${viewer}`);
  await expect(page.locator('input[type=file]')).toBeEnabled();
  // Timeline is available even before a file is loaded. Opening it establishes
  // a user layout which first-load initialization must also leave intact.
  await openAppMenu(page,'window');
  await page.getByRole('checkbox',{name:'Show Timeline',exact:true}).check();
  await page.evaluate(() => {
    const dock=(window as any).usdWorkbench.dock;
    dock.addFloatingGroup(dock.getPanel('timeline'),{width:720,height:180,x:410,y:500});
  });
  await expect(page.locator('[data-panel=timeline]')).toContainText('No animation');
  const chosen = await geometry(page);
  for(const animated of [true,false,true,false]) {
    await load(page,animated);
    await expect.poll(() => geometry(page)).toEqual(chosen);
    if(animated) await expect(page.getByRole('slider',{name:'Time code',exact:true})).toBeVisible();
    else await expect(page.locator('[data-panel=timeline]')).toContainText('No animation');
  }
  await page.screenshot({path:info.outputPath('static-floating-timeline.png')});
  // Persistence restores the user's floating group before animation metadata,
  // including an empty or static stage.
  await page.waitForTimeout(200); await page.reload();
  await expect(page.locator('input[type=file]')).toBeEnabled();
  await expect.poll(() => geometry(page)).toEqual(chosen);
  await load(page,true); await expect.poll(() => geometry(page)).toEqual(chosen);
  await clearStage(page);
  await expect(page.locator('[data-panel=timeline]')).toContainText('No animation');
  await expect.poll(() => geometry(page)).toEqual(chosen);
  await page.getByRole('button',{name:'Close Timeline',exact:true}).click();
  const closed = await geometry(page);
  await load(page,true); await expect.poll(() => geometry(page)).toEqual(closed);
  await load(page,false); await expect.poll(() => geometry(page)).toEqual(closed);
  await load(page,true); await expect.poll(() => geometry(page)).toEqual(closed);
  await page.waitForTimeout(200); await page.reload();
  await expect(page.locator('input[type=file]')).toBeEnabled();
  await load(page,true); await expect.poll(() => geometry(page)).toEqual(closed);
  expect(errors).toEqual([]);
});

test('zoom and pan the timeline independently of the playhead, then scrub individual frames', async ({page}, info) => {
  const path = '/test-fixtures/long-timeline.usda';
  await page.context().route(url => url.pathname === path, route => route.fulfill({
    contentType: 'text/plain', body: source(true).replaceAll('48', '11840'),
  }));
  await page.goto('/?viewer=three&render=beauty&file=' + path);
  await stageReady(page);
  await page.evaluate(async () => {
    const w = window as any;
    w.usdHydra.setPlaying(false);
    await w.usdHydra.setTime(3315);
    w.usdWorkbench.openPanel('timeline');
  });
  const slider = page.getByRole('slider', {name: 'Time code', exact:true});
  const range = () => slider.evaluate((s: HTMLInputElement) => [Number(s.min), Number(s.max)]);
  const current = () => page.evaluate(() => (window as any).usdHydra.renderedTime);
  const full = await range();
  const clock=page.getByRole('spinbutton',{name:'Current frame'});
  await expect(clock).toHaveValue('02:18.03');
  await clock.focus();
  await page.evaluate(() => (window as any).usdHydra.setPlaying(true));
  await expect.poll(current).toBeGreaterThan(3320);
  await expect(clock).toHaveValue('02:18.03');
  await page.keyboard.type('24');
  await clock.press('Tab');
  await expect.poll(current).toBe(24);
  await clock.fill('01:00.05'); await clock.press('Enter');
  await expect.poll(current).toBe(1445);
  await clock.fill('3315'); await clock.press('Tab');
  await expect.poll(current).toBe(3315);
  await expect(clock).toHaveValue('02:18.03');
  const top = (await page.locator('.usd-time-ticks').boundingBox())!;
  const bottom = (await page.locator('.usd-time-overview').boundingBox())!;
  expect(top.x).toBeCloseTo(bottom.x,1);
  expect(top.width).toBeCloseTo(bottom.width,1);
  const box = (await slider.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await range())[0]).toBeGreaterThan(full[0]);
  const [a,b] = await range();
  expect(Math.abs((a+b)/2 - (full[0]+full[1])/2) * box.width / (full[1]-full[0])).toBeLessThan(1);
  await page.mouse.wheel(50, 0);
  await expect.poll(async () => (await range())[0]).toBeGreaterThan(a);
  expect(await current()).toBe(3315);
  await slider.focus();
  await slider.press('f');
  for (let i=0;i<10;i++) await slider.press('=');
  const [left,right] = await range();
  expect(right-left).toBeLessThan(12);
  expect(left).toBeLessThan(3315); expect(right).toBeGreaterThan(3315);
  const markers = await page.locator('.usd-time-ticks span').allTextContents();
  expect(markers.length).toBeGreaterThanOrEqual(3);
  expect(Number(markers[1])-Number(markers[0])).toBeLessThanOrEqual(5);
  await slider.press('ArrowRight');
  await expect.poll(current).toBe(3316);
  await page.mouse.click(x, y);
  const selected = Number(await slider.inputValue());
  expect(Number.isInteger(selected)).toBe(true);
  await expect.poll(current).toBe(selected);
  await page.screenshot({path:info.outputPath('zoomed-timeline.png')});
  const overview = page.locator('.usd-time-overview');
  const nav = (await overview.boundingBox())!;
  await page.mouse.click(nav.x + nav.width * 0.8, nav.y + nav.height / 2);
  const jumped = await range();
  expect(jumped[0]).toBeGreaterThan(9000);
  await page.mouse.move(x,y);
  await page.mouse.down({button:'middle'});
  await page.mouse.move(x + box.width / 4,y,{steps:3});
  await page.mouse.up({button:'middle'});
  expect((await range())[0]).toBeLessThan(jumped[0]);
  expect(await current()).toBe(selected);
  await slider.press('f');
  expect(await range()).toEqual(full);
  await page.mouse.move(nav.x + 2, nav.y + nav.height / 2);
  await page.mouse.down();
  await page.mouse.move(nav.x + nav.width / 4, nav.y + nav.height / 2, {steps:4});
  await page.mouse.up();
  const trimmed = await range();
  expect(trimmed[0]).toBeGreaterThan(2000);
  expect(trimmed[1]).toBe(full[1]);
  await overview.dblclick();
  expect(await range()).toEqual(full);
  await expect(page.locator('.usd-time-ticks i').first()).toBeVisible();
});
