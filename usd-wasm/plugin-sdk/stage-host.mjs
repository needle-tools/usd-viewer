import {access, cp, mkdir, mkdtemp, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';

const [output, jspiBuild, asyncifyBuild, ...plugins] = process.argv.slice(2);
if (!asyncifyBuild) throw new Error('Usage: node stage-host.mjs OUTPUT JSPI_BUILD ASYNCIFY_BUILD [PLUGIN_DIR ...]');

async function resourceFiles(root, dir = 'resources') {
    const entries = await readdir(join(root, dir), {withFileTypes: true});
    const files = [];
    for (const entry of entries) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) files.push(...await resourceFiles(root, path));
        else if (entry.isFile()) files.push(path);
        else throw new Error(`Expected a regular plugin resource at ${join(root, path)}`);
    }
    return files.sort();
}

const destination = resolve(output);
await mkdir(dirname(destination), {recursive: true});
const temp = await mkdtemp(destination + '.tmp-');
try {
    await cp(new URL('../src/bindings/index.js', import.meta.url), join(temp, 'host.mjs'));
    await cp(new URL('./index.mjs', import.meta.url), join(temp, 'index.js'));
    await writeFile(join(temp, 'package.json'), '{"private":true,"type":"module"}\n');
    for (const [build, suffix] of [[jspiBuild, '.jspi'], [asyncifyBuild, '']]) {
        const bindings = join(build, 'pxr/usdImaging/hdEmscripten');
        for (const ext of ['js', 'wasm']) {
            const name = `emHdBindings${suffix}.${ext}`;
            await cp(join(bindings, name), join(temp, name), {mode: constants.COPYFILE_FICLONE});
        }
        await cp(join(bindings, 'generated/openusd-build-info.json'), join(temp, `openusd-build-info${suffix}.json`));
    }
    const manifest = [];
    for (const plugin of plugins) {
        const name = basename(resolve(plugin));
        if (!/^[\w.-]+$/.test(name) || manifest.some(item => item.name === name)) {
            throw new Error(`Plugin directories need distinct URL-safe names: ${name}`);
        }
        const target = join(temp, 'plugins', name);
        await access(join(plugin, 'resources/plugInfo.json'));
        const files = await resourceFiles(plugin);
        for (const file of ['jspi.wasm', 'asyncify.wasm', ...files]) {
            await cp(join(plugin, file), join(target, file));
        }
        manifest.push({name, files});
    }
    await writeFile(join(temp, 'plugins.json'), JSON.stringify(manifest, null, 2) + '\n');
    await rename(temp, destination);
} finally {
    await rm(temp, {recursive: true, force: true});
}
