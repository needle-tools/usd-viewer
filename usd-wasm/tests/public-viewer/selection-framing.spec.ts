import {test,expect} from './test';
import {stageReady} from './workbench-menus';

test('F frames an unbound GeomSubset rather than its whole parent mesh or stage',async({page})=>{
 await page.context().route(url=>url.pathname==='/subset-focus.usda',route=>route.fulfill({contentType:'text/plain',body:`#usda 1.0
(
 upAxis = "Y"
 metersPerUnit = 1
)
def Xform "World" {
 def Mesh "Panel" {
  uniform token subdivisionScheme = "none"
  point3f[] points = [(0,0,0),(2,0,0),(2,2,0),(0,2,0),(20,0,0),(22,0,0),(22,2,0),(20,2,0)]
  int[] faceVertexCounts = [4,4]
  int[] faceVertexIndices = [0,1,2,3,4,5,6,7]
  def GeomSubset "Chosen" {
   uniform token elementType = "face"
   int[] indices = [0]
  }
 }
}`}));
 await page.goto('/?workspace=studio&viewer=three&render=beauty&file=/subset-focus.usda');await stageReady(page);
 await page.evaluate(()=>(window as any).usdStagePanel.selectPrim('/World/Panel/Chosen'));
 await page.keyboard.press('f');
 await expect.poll(()=>page.evaluate(()=>(window as any)._controls.target.x)).toBeCloseTo(1,3);
 const framed=await page.evaluate(async()=>{const w=window as any;return w.usdViewportInteraction.focus({instant:true});});
 expect(framed.bounds.min).toEqual([0,0,0]);expect(framed.bounds.max).toEqual([2,2,0]);
});

for (const [file, prim, baseX, baseY, scale] of [
  ['skeleton-only','/Rig',0,0,1],
  ['scaled-rig','/Mounted',4,2,.01],
  ['rig-with-marker','/Rig',0,0,1],
] as const) {
  for (const viewer of ['three','needle']) test(viewer+' frames the posed skeleton in '+file,async({page})=>{
    await page.goto('/?workspace=studio&viewer='+viewer+'&render=basic&file=/test-fixtures/regressions/framing/'+file+'.usda');
    await stageReady(page);
    await page.evaluate(async({prim,file})=>{
      const w=window as any;
      if (file==='rig-with-marker') {
        if (w.usdHydra.includedPurposes.includes('guide')) throw Error('Guides should start hidden beside ordinary geometry');
        await w.usdHydra.setIncludedPurposes([...w.usdHydra.includedPurposes,'guide']);
      }
      w.usdHydra.setPlaying(false);
      await w.usdHydra.setTime(24);
      w.usdStagePanel.selectPrim(prim);
    },{prim,file});
    await page.keyboard.press('f');
    await expect.poll(()=>page.evaluate(({baseX,baseY,scale})=>{
      const w=window as any, camera=w.needleEngineContext?.mainCamera || w.camera;
      // Needle Engine displays the centimeter stages in meters.
      const units=w.needleEngineContext && scale===1 ? .01 : 1;
      const tips=[0,80,160].map(height=>camera.position.clone().set(baseX+100*scale,baseY+height*scale,0).multiplyScalar(units).project(camera));
      return tips.every(p=>Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1)
        && Math.abs(tips[2].y-tips[0].y)>.5 && Math.abs(tips[1].x)<.01 && Math.abs(tips[1].y)<.01;
    },{baseX,baseY,scale})).toBe(true);
  });
}
