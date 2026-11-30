import {test,expect} from './test';
import {openFiles,stageReady} from './workbench-menus';

// Top row red, bottom row blue. TGA stores the bottom row first in this fixture.
function tga() {
  const header=Buffer.alloc(18);
  header[2]=2; header.writeUInt16LE(1,12); header.writeUInt16LE(2,14); header[16]=32; header[17]=8;
  return Buffer.concat([header,Buffer.from([255,0,0,128,0,0,255,255])]);
}

function dds(compressed:boolean) {
  const header=Buffer.alloc(128);
  header.write('DDS '); header.writeUInt32LE(124,4); header.writeUInt32LE(0x1007,8);
  header.writeUInt32LE(compressed?8:2,12); header.writeUInt32LE(compressed?4:1,16);
  header.writeUInt32LE(32,76); header.writeUInt32LE(0x1000,108);
  if (compressed) {
    header.writeUInt32LE(4,80); header.write('DXT1',84);
    // Two BC1 blocks with all texels using their first RGB565 endpoint.
    const blocks=Buffer.alloc(16); blocks.writeUInt16LE(0xf800); blocks.writeUInt16LE(0x001f,8);
    return Buffer.concat([header,blocks]);
  }
  header.writeUInt32LE(65,80); header.writeUInt32LE(32,88);
  [0xff0000,0xff00,0xff,0xff000000].forEach((mask,i)=>header.writeUInt32LE(mask,92+4*i));
  return Buffer.concat([header,Buffer.from([0,0,255,255,255,0,0,128])]);
}

for (const viewer of ['three','needle']) test(`${viewer}: Files previews TGA, BGRA DDS and BC1 DDS with the authored orientation`,async({page})=>{
  await page.goto('/?workspace=studio&viewer='+viewer+'&render=basic&file=/test-fixtures/coverage/core/animated-translation.usda');
  await stageReady(page);
  const mask=dds(true);
  mask.writeUInt32LE(5,80); // DDPF_FOURCC | DDPF_ALPHAPIXELS.
  mask.writeUInt32LE(0,136); mask.writeUInt32LE(0xffffffff,140); // Fully transparent BC1 block.
  const files=[['sample.tga',tga()],['sample.dds',dds(false)],['blocks.dds',dds(true)],['mask.dds',mask]] as const;
  await page.locator('input[type=file]').setInputFiles([
    {name:'root.usda',mimeType:'text/plain',buffer:Buffer.from('#usda 1.0\ndef Cube "Box" {}\n')},
    ...files.map(([name,buffer])=>({name,mimeType:'application/octet-stream',buffer})),
  ]);
  await page.waitForFunction(()=>(window as any).usdStage?.GetPrimAtPath('/Box').IsValid());
  await stageReady(page); await openFiles(page);
  await page.evaluate(()=>(window as any).usdWorkbench.dock.getPanel('code').api.maximize());
  for (const [name] of files) {
    await page.getByRole('treeitem',{name,exact:true}).click();
    const preview=page.getByRole('img',{name,exact:true});
    await expect(preview).toBeVisible();
    const pixels=await preview.evaluate((canvas:HTMLCanvasElement)=>{
      const context=canvas.getContext('2d')!;
      return [0,canvas.height-1].map(y=>Array.from(context.getImageData(0,y,1,1).data));
    });
    const bottom=name==='mask.dds' ? [0,0,0,0] : [0,0,255,name==='blocks.dds'?255:128];
    expect(pixels).toEqual([[255,0,0,255],bottom]);
  }
});
