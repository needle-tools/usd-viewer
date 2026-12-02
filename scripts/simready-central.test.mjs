import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SIMREADY_CENTRAL_URL} from '../public/viewer-asset-links.js';
import {createSimreadyCentralLibrary} from '../public/viewer-simready-central.js';

const revision = 'a'.repeat(40);
const source = (publisher, path) => `https://huggingface.co/datasets/${publisher}/simready-assets/blob/${revision}/${path}`;

test('SimReady Central follows the live cursor and keeps its revision-pinned USD and preview links', async () => {
	const nvidia = source('nvidia', 'box/simready_usd/Box.usd');
	const partner = source('Publisher', 'robot/simready_usd/Robot%20Arm.usda');
	const calls = [];
	const library = createSimreadyCentralLibrary({request: async (value, {cache}) => {
		const url = new URL(value);
		assert.equal(url.origin, new URL(SIMREADY_CENTRAL_URL).origin);
		assert.equal(url.pathname, '/search');
		assert.equal(cache, 'no-store');
		calls.push(url.searchParams.get('cursor'));
		if (!url.searchParams.has('cursor')) {
			return Response.json([{url: nvidia}], {headers: {'X-Next-Cursor': 'next +='}});
		}
		return Response.json([{url: nvidia}, {url: partner}, {url: source('Bad', 'unrelated.txt')},
			{url: source('Bad', 'bad%XX.usd')}, {url: partner.replace('huggingface.co', 'example.com')}]);
	}});
	const catalogue = await library.load();
	assert.deepEqual(calls, [null, 'next +=']);
	assert.deepEqual([...catalogue.publishers.keys()], ['NVIDIA', 'Publisher']);
	assert.equal(catalogue.cards.length, 2);
	const [robot] = catalogue.publishers.get('Publisher');
	assert.equal(robot.name, 'Robot Arm');
	assert.equal(robot.source, partner);
	assert.equal(robot.url, partner.replace('/blob/', '/resolve/'));
	assert.equal(new URL(robot.thumbnail).pathname, '/images');
	assert.equal(new URL(robot.thumbnail).searchParams.get('asset_url'), partner);
	assert.equal(await library.load(), catalogue);
});

test('SimReady Central can be reopened after a fetch failure', async () => {
	let attempts = 0;
	const library = createSimreadyCentralLibrary({request: async () => ++attempts === 1
		? new Response(null, {status: 503})
		: Response.json([{url: source('nvidia', 'Box.usd')}])});
	await assert.rejects(library.load(), /HTTP 503/);
	assert.equal((await library.load()).cards.length, 1);
});

test('USD Search sends publisher and profile filters and preserves NVIDIA ranking and cursor', async () => {
	const nvidia = source('nvidia', 'zeta/Gripper.usd');
	const next = source('nvidia', 'alpha/Clamp.usd');
	const controller = new AbortController();
	let requestSignal;
	const library = createSimreadyCentralLibrary({request: async (value, {signal}) => {
		const params = new URL(value).searchParams;
		assert.equal(params.get('description'), 'pick up a washer');
		assert.equal(params.get('filter_url_regexp'), '.*/datasets/nvidia/.*');
		assert.equal(params.get('filter_by_properties'), 'simready_metadata_validation__profile=Robot-Gripper');
		assert.equal(params.get('cursor'), 'page 2');
		requestSignal = signal;
		return Response.json([{url: nvidia}, {url: next}, {url: nvidia}], {headers: {'X-Next-Cursor': 'page 3'}});
	}});
	const results = await library.search({description: 'pick up a washer', publisher: 'NVIDIA',
		profile: 'Robot-Gripper', cursor: 'page 2', signal: controller.signal});
	assert.deepEqual(results.cards.map(card => card.name), ['Gripper', 'Clamp']);
	assert.equal(results.cursor, 'page 3');
	controller.abort();
	assert.equal(requestSignal.aborted, true);
});

test('profile counts use scoped one-result searches and leave unknown counts unset', async () => {
	const root = source('Publisher', 'Robot.usd');
	let count = 0;
	const library = createSimreadyCentralLibrary({request: async value => {
		const params = new URL(value).searchParams;
		assert.equal(params.get('limit'), '1');
		assert.equal(params.get('description'), 'robot arm');
		assert.equal(params.get('filter_url_regexp'), '.*/datasets/Publisher/.*');
		assert.equal(params.get('filter_by_properties'), 'simready_metadata_validation__profile=Robot-Body');
		switch (count++) {
			case 0: return Response.json([{url: root}], {headers: {'X-Paginable-Total': '7'}});
			case 1: return Response.json([{url: root}]);
			default: return Response.json([]);
		}
	}});
	const options = {description: 'robot arm', publisher: 'Publisher', profile: 'Robot-Body'};
	assert.equal(await library.profileCount(options), 7);
	assert.equal(await library.profileCount(options), null);
	assert.equal(await library.profileCount(options), 0);
});
