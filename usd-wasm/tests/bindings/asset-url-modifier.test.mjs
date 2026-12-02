import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getUsdModule} from '../../src/bindings/index.js';

test('composes a remote stage in Node from caller-owned memory', {timeout: 30_000}, async () => {
    const root = 'https://project.invalid/scene.usda';
    const parts = ['first', 'second', 'third', 'fourth'];
    const layers = new Set(parts.map(part => new URL(`parts/${part}.usda`, root).href));
    const references = parts.map(part =>
        `def Xform "${part}" (prepend references = @parts/${part}.usda@</Subject>) {}\n`);
    const rootUrl = URL.createObjectURL(new Blob(['#usda 1.0\n', ...references]));
    const layerBytes = new TextEncoder().encode(`#usda 1.0
def Xform "Subject" {
    def Cube "ComposedCube" {}
}
`).buffer;
    const requests = [];
    try {
        const USD = await getUsdModule({urlModifier(url, context) {
            requests.push({url, operation: context.operation, method: context.method});
            if (url === root) return rootUrl;
            if (layers.has(url)) return layerBytes;
            throw new Error(`Unexpected asset request: ${url}`);
        }});
        const stage = await USD.OpenStage(root);
        try {
            for (const part of parts) {
                const prim = stage.GetPrimAtPath(`/${part}/ComposedCube`);
                try { assert.equal(prim.IsValid(), true); }
                finally { prim.delete(); }
            }
        } finally {
            USD.ReleaseStage(stage);
        }
        assert.deepEqual(requests.map(({url}) => url).sort(), [root, ...layers].sort());
        assert.ok(requests.every(({operation, method}) => operation === 'load' && method === 'GET'));
        assert.ok(layerBytes.byteLength > 0);
    } finally {
        URL.revokeObjectURL(rootUrl);
    }
});
