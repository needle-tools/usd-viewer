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

const paintMaterial = `def Material "Paint" {
    token outputs:surface.connect=</Paint/Surface.outputs:surface>
    def Shader "Surface" {
        uniform token info:id="UsdPreviewSurface"
        color3f inputs:diffuseColor.connect=</Paint/Color.outputs:result>
        token outputs:surface
    }
    def Shader "Color" {
        uniform token info:id="UsdPrimvarReader_float3"
        string inputs:varname="tint"
        float3 outputs:result
    }
}`;

function readInstanceColors(scene) {
    const colors = new Map();
    scene.traverseVisible(mesh => {
        if (!mesh.isInstancedMesh) return;
        const binding = mesh.material.userData.usdPreviewPrimvars.find(b => b.input === 'diffuseColor');
        const attr = mesh.geometry.getAttribute(binding.attribute);
        for (let i = 0; i < mesh.count; i++) {
            const index = attr.isInstancedBufferAttribute ? i : 0;
            const x = mesh.instanceMatrix.getComponent(i, 12);
            colors.set(x, [attr.getX(index), attr.getY(index), attr.getZ(index)]);
        }
    });
    return colors;
}

test('material readers sample point-instancer colors in visible prototype order', async () => {
    const source = `#usda 1.0
(startTimeCode=1; endTimeCode=3)
${paintMaterial}
def PointInstancer "Items" {
    rel prototypes=[<A>,<B>]
    int[] protoIndices=[0,1,0,1]
    int64[] ids=[10,11,12,13]
    int64[] invisibleIds.timeSamples={1:[11],2:[]}
    point3f[] positions=[(0,0,0),(1,0,0),(2,0,0),(3,0,0)]
    color3f[] primvars:tint (interpolation="varying")
    color3f[] primvars:tint.timeSamples={
        1:[(1,0,0),(0,1,0),(0,0,1),(1,1,0)],
        2:[(1,0,0),(0,1,0),(0,0,1),(1,1,0)],
        3:[(0,1,1),(1,0,1),(1,1,1),(0,0,0)]
    }
    def Cube "A" (prepend apiSchemas=["MaterialBindingAPI"]) {
        rel material:binding=</Paint>
    }
    def Sphere "B" (prepend apiSchemas=["MaterialBindingAPI"]) {
        rel material:binding=</Paint>
    }
}`;
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({USD, scene, url: 'colors.usda', buffer: new TextEncoder().encode(source)});
    try {
        await handle.ready();
        for (const time of [1, 2, 3, 1]) {
            await handle.setTime(time);
            const colors = readInstanceColors(scene);
            const expected = time === 3 ? [[0,1,1],[1,0,1],[1,1,1],[0,0,0]] : [[1,0,0],[0,1,0],[0,0,1],[1,1,0]];
            const visible = time === 1 ? [0,2,3] : [0,1,2,3];
            assert.deepEqual([...colors.keys()].sort(), visible);
            for (const x of visible) assert.deepEqual(colors.get(x), expected[x], `instance ${x} at frame ${time}`);
        }
    } finally { await handle.dispose(); }
});

test('nested instances inherit their parent tint and preserve a closer override', async () => {
    const source = `#usda 1.0
${paintMaterial}
class Xform "Part" {
    def Cube "Face" (prepend apiSchemas=["MaterialBindingAPI"]) {
        rel material:binding=</Paint>
    }
}
class Xform "Pair" {
    def Xform "First" (instanceable=true; references=</Part>) {}
    def Xform "Second" (instanceable=true; references=</Part>) {
        double3 xformOp:translate=(1,0,0)
        uniform token[] xformOpOrder=["xformOp:translate"]
    }
}
def Xform "Left" (instanceable=true; references=</Pair>) {
    color3f primvars:tint=(1,0,0)
}
def Xform "Right" (references=</Pair>) {
    color3f primvars:tint=(0,1,0)
    double3 xformOp:translate=(4,0,0)
    uniform token[] xformOpOrder=["xformOp:translate"]
    over "Second" {
        color3f primvars:tint=(0,0,1)
    }
}`;
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({USD, scene, url: 'nested.usda', buffer: new TextEncoder().encode(source)});
    try {
        await handle.ready();
        assert.deepEqual(readInstanceColors(scene), new Map([
            [0, [1, 0, 0]], [1, [1, 0, 0]], [4, [0, 1, 0]], [5, [0, 0, 1]],
        ]));
    } finally { await handle.dispose(); }
});

test('a native instance under a point prototype reads its inherited primvar at the instance path', async () => {
    const source = `#usda 1.0
(startTimeCode=1; endTimeCode=2)
${paintMaterial}
class Xform "Part" {
    def Cube "Body" (prepend apiSchemas=["MaterialBindingAPI"]) {
        rel material:binding=</Paint>
    }
}
def PointInstancer "Shelf" {
    rel prototypes=[<Left>,<Right>]
    int[] protoIndices=[0,1]
    point3f[] positions=[(0,0,0),(1,0,0)]
    def Xform "Left" {
        color3f primvars:tint.timeSamples={1:(1,0,0), 2:(0,0,1)}
        def Xform "Shape" (instanceable=true; references=</Part>) {}
    }
    def Xform "Right" {
        color3f primvars:tint=(0,1,0)
        def Xform "Shape" (instanceable=true; references=</Part>) {}
    }
}`;
    const scene = new Group();
    const handle = await createThreeHydra({USD: await getUsdModule(), scene,
        url: 'shelf.usda', buffer: new TextEncoder().encode(source)});
    try {
        await handle.ready();
        for (const time of [1, 2, 1]) {
            await handle.setTime(time);
            assert.deepEqual(readInstanceColors(scene), new Map([
                [0, time === 1 ? [1,0,0] : [0,0,1]], [1, [0,1,0]],
            ]));
        }
    } finally { await handle.dispose(); }
});
