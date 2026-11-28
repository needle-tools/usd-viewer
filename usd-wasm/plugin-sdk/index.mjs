// Entry point for a deployment built with host.cmake. The manifest belongs
// to the deployment, so opening a USD file cannot add executable plugins.
import {getUsdModule as createHost, getOpenUsdBuildInfo, selectAsyncRuntime} from './host.mjs';

export {getOpenUsdBuildInfo, selectAsyncRuntime};
let ready;

async function read(url) {
    if (url.protocol === 'file:') return (await import('node:fs/promises')).readFile(url);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Cannot load ${url}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
}

async function start(options) {
    const profile = selectAsyncRuntime(options);
    const manifest = new URL('./plugins.json', import.meta.url);
    const plugins = JSON.parse(new TextDecoder().decode(await read(manifest)));
    const {fileURLToPath} = manifest.protocol === 'file:' ? await import('node:url') : {};
    const libraries = plugins.map(({name}) => {
        const binary = new URL(`./plugins/${name}/${profile}.wasm`, manifest);
        return fileURLToPath ? fileURLToPath(binary) : binary.href;
    });
    const mounted = await Promise.all(plugins.flatMap(({name, files}) => files.map(async file => ({
        path: `/usd/${name}/${file}`,
        bytes: await read(new URL(`./plugins/${name}/${file}`, manifest)),
    }))));
    return createHost({
        ...options, asyncRuntime: profile, dynamicLibraries: libraries,
        locateFile: file => libraries.includes(file) ? file : options.locateFile?.(file),
        preRun: [...(options.preRun || []), module => {
            for (const {path, bytes} of mounted) {
                const split = path.lastIndexOf('/');
                const parent = path.slice(0, split);
                module.FS_createPath('/', parent.slice(1), true, true);
                module.FS_createDataFile(parent, path.slice(split + 1), bytes, true, false);
            }
        }],
    });
}

export function getUsdModule(options = {}) {
    return ready ??= start(options);
}

export async function loadOpenUsdBuildInfo(options) {
    return getOpenUsdBuildInfo(await getUsdModule(options));
}
