import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Group} from 'three';
import {getUsdModule} from '../runtime.mjs';
import {createThreeHydra} from '../../src/create.three.js';

const stage = `#usda 1.0
(
    defaultPrim = "World"
    startTimeCode = 1
    endTimeCode = 2
    upAxis = "Y"
)
def Xform "World"
{
    def PointInstancer "Books" (
        append inactiveIds = [12]
    )
    {
        rel prototypes = [<Prototypes/VisibleBook>, <Prototypes/MaskedBook>]
        int[] protoIndices = [0, 1, 1]
        int64[] ids = [4, 12, 7]
        int64[] invisibleIds.timeSamples = {1: [7], 2: []}
        point3f[] positions = [(0, 0, 0), (2, 0, 0), (4, 0, 0)]

        def Scope "Prototypes"
        {
            def Cube "VisibleBook"
            {
                double size = 1
            }
            def Sphere "MaskedBook"
            {
                double radius = 0.5
            }
        }
    }
}
`;

test('a fully masked prototype stays hidden and can gain visible instances on a later frame', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({
        USD, scene, url: 'masked-point-instancer.usda', buffer: new TextEncoder().encode(stage).buffer,
    });
    try {
        await handle.ready();
        const visibleInstances = () => {
            let count = 0;
            scene.traverseVisible(object => { if (object.isInstancedMesh) count += object.count; });
            return count;
        };
        assert.equal(visibleInstances(), 1);

        await handle.setTime(2);
        assert.equal(visibleInstances(), 2);

        await handle.setTime(1);
        assert.equal(visibleInstances(), 1);
    } finally {
        await handle.dispose();
    }
});
