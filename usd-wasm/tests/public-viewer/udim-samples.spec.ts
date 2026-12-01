import {readFile} from 'node:fs/promises';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {test, expect} from './test';
import {openSamples, selectExampleFolder, stageReady} from './workbench-menus';

const samples = [
	{
		label: 'Kiln Tiles', mesh: 'Glaze', tiles: [1001, 1002, 1011, 1012],
		images: ['glaze.1001.png', 'glaze.1002.png', 'glaze.1011.png', 'glaze.1012.png'],
	},
	{
		label: 'Night Signal', mesh: 'Screens', tiles: [1002, 1011, 1013],
		images: ['scan.1002.png', 'scan.1011.png', 'scan.1013.png'],
	},
	{
		label: 'Enamel Repair', mesh: 'OriginalEnamel', tiles: [1001, 1002],
		images: ['enamel.1001.png', 'enamel.1002.png', 'relief.1001.png', 'relief.1002.png'],
	},
];

for (const sample of samples) test(`${sample.label} loads from Examples and packages its available tiles`, async ({page}, info) => {
	await page.goto('/?viewer=three&render=basic');
	await openSamples(page);
	await selectExampleFolder(page, 'needle');
	await page.getByRole('button', {name: /^UDIM Textures/}).click();
	await page.locator('.gallery-card').filter({hasText: sample.label}).click();
	await stageReady(page);
	const textures = await page.evaluate(async mesh => {
		const handle = (window as any).usdHydra;
		await handle.materialsReady();
		let material: any, repairSwatch: any;
		handle.scene.traverse((object: any) => {
			if (object.isMesh && object.name === mesh) material = object.material;
			if (object.isMesh && object.name === 'RepairSwatch') repairSwatch = object.material;
		});
		return {
			color: material?.map?.userData.usdUdim?.tiles,
			normal: material?.normalMap?.userData.usdUdim?.tiles,
			repairColor: repairSwatch?.color?.toArray(),
			repairRoughness: repairSwatch?.roughness,
		};
	}, sample.mesh);
	expect(textures.color).toEqual(sample.tiles);
	if (sample.mesh === 'OriginalEnamel') {
		expect(textures.normal).toEqual(sample.tiles);
		expect(textures.repairColor).toHaveLength(3);
		[0.52, 0.11, 0.08].forEach((value, index) => expect(textures.repairColor[index]).toBeCloseTo(value));
		expect(textures.repairRoughness).toBeCloseTo(0.52);
	}
	await page.locator('#usd-viewport').screenshot({path: info.outputPath('viewport.png')});

	const download = page.getByRole('button', {name: 'Download', exact: true});
	await download.click();
	const pending = page.waitForEvent('download');
	await page.getByRole('menuitem', {name: 'USDZ', exact: true}).click();
	const file = await pending;
	const entries = unzipSync(new Uint8Array(await readFile((await file.path())!)));
	const members = Object.keys(entries);
	expect(members.filter(name => name.endsWith('.png')).map(name => name.split('/').pop()).sort()).toEqual(sample.images);
	if (sample.mesh === 'Screens') expect(members.some(name => name.endsWith('/scan.usda'))).toBe(true);
	if (sample.mesh === 'OriginalEnamel') {
		await expect(page.locator('.usd-download-status[data-notice=warning]')).toHaveText('Downloaded without enamel.1003.png');
	}
});
