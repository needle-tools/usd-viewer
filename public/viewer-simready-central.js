import {SIMREADY_CENTRAL_URL} from './viewer-asset-links.js';

const rootPath = /^\/datasets\/([-\w.]+)\/[-\w.]+\/(?:blob|resolve)\/[a-f0-9]{40}\/(.+\.usd[acz]?)$/i;

function catalogueCard(entry) {
	let source, search;
	try {
		source = new URL(entry?.url);
		search = decodeURIComponent(source.pathname);
	} catch { return; }
	const match = source.pathname.match(rootPath);
	if (source.origin !== 'https://huggingface.co' || !match) return;

	const [, owner, path] = match;
	const publisher = owner === 'nvidia' ? 'NVIDIA' : owner;
	const name = decodeURIComponent(path.split('/').at(-1)).replace(/\.usd[acz]?$/i, '').replace(/[_-]+/g, ' ');
	const usd = new URL(source);
	usd.pathname = source.pathname.replace(/^(\/datasets\/[^/]+\/[^/]+\/)blob\//, '$1resolve/');
	usd.search = '';
	usd.hash = '';
	const thumbnail = new URL('images', SIMREADY_CENTRAL_URL);
	thumbnail.searchParams.set('asset_url', entry.url);
	return {name, publisher, meta: publisher, search,
		url: usd.href, source: source.href, thumbnail: thumbnail.href};
}

export function createSimreadyCentralLibrary({request = globalThis.fetch} = {}) {
	let pending;
	async function fetchResponse(index, signal) {
		const timeout = AbortSignal.timeout(20000);
		const response = await request(index.href, {cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout});
		if (!response.ok) throw new Error(`SimReady Central: HTTP ${response.status}`);
		return response;
	}

	async function fetchPage(index, signal) {
		const response = await fetchResponse(index, signal);
		const entries = await response.json();
		if (!Array.isArray(entries)) throw new Error('Invalid SimReady Central catalogue.');
		const cards = new Map();
		for (const entry of entries) {
			const card = catalogueCard(entry);
			if (card && !cards.has(card.url)) cards.set(card.url, card);
		}
		return {cards: [...cards.values()], cursor: response.headers.get('X-Next-Cursor')};
	}

	function load() {
		pending ||= (async () => {
			const index = new URL('search', SIMREADY_CENTRAL_URL);
			index.searchParams.set('limit', '10000');
			const assets = new Map(), cursors = new Set();
			do {
				const {cards, cursor} = await fetchPage(index);
				for (const card of cards) assets.set(card.url, card);
				if (!cursor) break;
				if (cursors.has(cursor)) throw new Error('Invalid SimReady Central pagination.');
				cursors.add(cursor);
				index.searchParams.set('cursor', cursor);
			} while (true);

			const cards = [...assets.values()].sort((a, b) => a.publisher.localeCompare(b.publisher)
				|| a.name.localeCompare(b.name) || a.url.localeCompare(b.url));
			const publishers = new Map();
			for (const card of cards) {
				if (!publishers.has(card.publisher)) publishers.set(card.publisher, []);
				publishers.get(card.publisher).push(card);
			}
			return {cards, publishers};
		})().catch(error => {
			pending = undefined;
			throw error;
		});
		return pending;
	}

	function searchUrl({description, publisher, profile, cursor}, limit) {
		const index = new URL('search', SIMREADY_CENTRAL_URL);
		index.searchParams.set('limit', String(limit));
		if (description) index.searchParams.set('description', description);
		if (publisher) {
			const owner = (publisher === 'NVIDIA' ? 'nvidia' : publisher).replace(/\./g, '\\.');
			index.searchParams.set('filter_url_regexp', `.*/datasets/${owner}/.*`);
		}
		if (profile) index.searchParams.set('filter_by_properties', `simready_metadata_validation__profile=${profile}`);
		if (cursor) index.searchParams.set('cursor', cursor);
		return index;
	}

	function search({signal, ...options}) {
		return fetchPage(searchUrl(options, 48), signal);
	}

	async function profileCount({signal, ...options}) {
		const response = await fetchResponse(searchUrl(options, 1), signal);
		const total = response.headers.get('X-Paginable-Total');
		const entries = await response.json();
		if (!Array.isArray(entries)) throw new Error('Invalid SimReady Central count response.');
		if (!entries.length) return 0;
		// The service reports the number of results that its cursor can reach.
		const count = Number(total);
		return total?.trim() && Number.isSafeInteger(count) && count > 0 ? count : null;
	}
	return {load, search, profileCount};
}
