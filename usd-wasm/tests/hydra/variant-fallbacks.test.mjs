import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {getUsdModule} from '../runtime.mjs';

test('resource plugins configure ordinary stage opens and respect authored variant choices', async () => {
    const lesson = new URL('../fixtures/coverage/usd-lessons/', import.meta.url);
    const resources = await readFile(new URL('project-resources/plugInfo.json', lesson));
    const USD = await getUsdModule({preRun: [module => {
        const path = '/usd/testProject/resources';
        module.FS_createPath('/', path.slice(1), true, true);
        module.FS_createDataFile(path, 'plugInfo.json', resources, true, false);
    }]});
    const buffer = await readFile(new URL('project-variants.usda', lesson));
    USD.FS_createDataFile('/', 'variants.usda', buffer, true, false);
    const stage = await USD.OpenStage('/variants.usda');
    try {
        for (const [name, expected] of [['Selected', 'needle'], ['Unselected', 'beacon']]) {
            const prim = stage.GetPrimAtPath('/World/' + name);
            try { assert.equal(prim.GetVariantSelection('dialMarker'), expected); }
            finally { prim.delete(); }
        }
    } finally { stage.delete(); }
});
