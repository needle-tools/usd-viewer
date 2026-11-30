import {test, expect} from './test';
import {openFiles,stageReady} from './workbench-menus';

test('Files uses the full screen and restores its dock width',async({page})=>{
  await page.goto('/?workspace=studio');
  await openFiles(page);
  const files=page.locator('.usd-code');
  await files.getByRole('button',{name:'Files fullscreen'}).click();
  await expect(files).toHaveAttribute('data-sidebar','true');
  expect(await files.evaluate(el=>el===document.fullscreenElement)).toBe(true);
  await files.getByRole('button',{name:'Exit fullscreen'}).click();
  await expect(files).toHaveAttribute('data-sidebar','false');
});

test('fullscreen viewport reveals panels at their current dock edges and restores the workspace',async({page})=>{
  await page.goto('/?workspace=studio&viewer=three&render=basic&file=/test-fixtures/coverage/core/animated-translation.usda');
  await stageReady(page);
  await page.evaluate(()=>{
    const w=(window as any).usdWorkbench;
    w.openPanel('timeline');
    w.dock.getPanel('code').api.moveTo({group:w.dock.getPanel('stage').group});
    w.dock.getPanel('simulation').api.moveTo({group:w.dock.getPanel('viewport').group,skipSetActive:true});
    w.dock.getPanel('stage').api.setActive();
  });
  await page.getByRole('button',{name:'Viewport fullscreen'}).click();
  const viewport=page.locator('.usd-panel-viewport');
  await viewport.getByRole('button',{name:'Show left panels'}).hover();
  await viewport.getByRole('button',{name:'Files',exact:true}).click();
  const files=viewport.locator('.usd-code');
  await expect(files).toBeVisible();
  await files.getByRole('button',{name:'Files fullscreen'}).click();
  await expect(files).toHaveAttribute('data-sidebar','true');
  await files.getByRole('button',{name:'Exit fullscreen'}).click();
  await expect.poll(()=>viewport.evaluate(el=>el===document.fullscreenElement)).toBe(true);
  await viewport.getByRole('button',{name:'Show bottom panels'}).hover();
  await expect(viewport.locator('[data-panel=timeline]')).toBeVisible();
  const drawer=viewport.locator('[data-side=bottom] .usd-edge-surface');
  const divider=drawer.getByRole('separator',{name:'Resize Timeline'});
  const height=(await drawer.boundingBox())!.height;
  const timeline=drawer.locator('.usd-timeline');
  await expect(timeline).toBeVisible();
  const content=await timeline.boundingBox(),header=await drawer.locator('.usd-edge-header').boundingBox();
  expect(height).toBeCloseTo(content!.height+header!.height+2,0);
  expect(height).toBeLessThan(125);
  await divider.focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(async()=>(await drawer.boundingBox())!.height).toBe(Math.round(height)+40);
  const grip=(await divider.boundingBox())!;
  await page.mouse.move(grip.x+grip.width/2,grip.y+2);await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2,grip.y-58,{steps:4});await page.mouse.up();
  await expect.poll(async()=>(await drawer.boundingBox())!.height).toBe(Math.round(height)+100);
  await viewport.getByRole('button',{name:'Show right panels'}).hover();
  await expect(viewport.locator('[data-panel=properties]')).toBeVisible();
  await viewport.getByRole('button',{name:'Show top panels'}).hover();
  await expect(viewport.locator('[data-panel=simulation]')).toBeVisible();
  await viewport.getByRole('button',{name:'Show bottom panels'}).hover();
  await expect.poll(async()=>(await drawer.boundingBox())?.height).toBe(Math.round(height)+100);
  await expect(viewport.getByRole('button',{name:'Exit fullscreen'})).toHaveCount(0);
  await page.evaluate(()=>document.exitFullscreen());
  await expect(viewport.locator('[data-panel]')).toHaveCount(0);
  expect(await page.evaluate(()=>{
    const dock=(window as any).usdWorkbench.dock;
    return dock.getPanel('code').group===dock.getPanel('stage').group && dock.getPanel('stage').api.isVisible;
  })).toBe(true);
});
