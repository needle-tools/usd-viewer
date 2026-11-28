import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkBalance } from './check.mjs';

const [, , entry, asyncRuntime] = process.argv;
if (!entry || !['jspi', 'asyncify'].includes(asyncRuntime)) {
    throw new Error('Usage: node node.mjs <bindings entry file or directory with loader.mjs> <jspi|asyncify>');
}
const loader = (await stat(entry)).isDirectory() ? resolve(entry, 'loader.mjs') : resolve(entry);
const { getUsdModule } = await import(pathToFileURL(loader));
const USD = await getUsdModule({ asyncRuntime });
await checkBalance(USD, await readFile(new URL('../../tests/fixtures/coverage/openexec/balance.usda', import.meta.url)));
// The standalone CLI owns the Emscripten pthread pool.
process.stdout.write('', () => process.exit(0));
