import assert from 'node:assert/strict';
import test from 'node:test';
import {Group, Vector3} from 'three';
import {getUsdModule} from '../runtime.mjs';
import {createThreeHydra} from '../../src/create.three.js';

const identity = '((1,0,0,0),(0,1,0,0),(0,0,1,0),(0,0,0,1))';
const source = `#usda 1.0
(startTimeCode=1; endTimeCode=3; upAxis="Y")
def Material "Cloth" {
    token outputs:surface.connect=</Cloth/Surface.outputs:surface>
    def Shader "Surface" {
        uniform token info:id="UsdPreviewSurface"
        color3f inputs:diffuseColor.connect=</Cloth/Color.outputs:result>
        token outputs:surface
    }
    def Shader "Color" {
        uniform token info:id="UsdPrimvarReader_float3"
        string inputs:varname="tint"
        float3 inputs:fallback=(1,0,1)
        float3 outputs:result
    }
}
class SkelRoot "Rig" (prepend apiSchemas=["SkelBindingAPI","MaterialBindingAPI"]) {
    def Skeleton "Bones" {
        uniform token[] joints=["Hip"]
        uniform matrix4d[] restTransforms=[${identity}]
        uniform matrix4d[] bindTransforms=[${identity}]
    }
    def Mesh "Skin" (prepend apiSchemas=["SkelBindingAPI"]) {
        rel skel:skeleton=</Rig/Bones>
        point3f[] points=[(0,0,0),(1,0,0),(0,1,0)]
        normal3f[] normals=[(1,0,0),(1,0,0),(1,0,0)] (interpolation="vertex")
        int[] faceVertexCounts=[3]
        int[] faceVertexIndices=[0,1,2]
        uniform token subdivisionScheme="none"
        int[] primvars:skel:jointIndices=[0,0,0] (interpolation="vertex"; elementSize=1)
        float[] primvars:skel:jointWeights=[1,1,1] (interpolation="vertex"; elementSize=1)
    }
}
${['Left','Right'].map((name,i) => `
def SkelRoot "${name}" (instanceable=true; prepend references=</Rig>) {
    rel material:binding=</Cloth>
    color3f primvars:tint=${i ? '(0,1,0)' : '(1,0,0)'} (interpolation="constant")
    rel skel:animationSource=</${name}Motion>
}
def SkelAnimation "${name}Motion" {
    uniform token[] joints=["Hip"]
    float3[] translations.timeSamples={1:[(0,0,0)],3:[(${i ? 4 : -4},0,0)]}
    quatf[] rotations.timeSamples={1:[(1,0,0,0)],3:[(0,0,0,${i ? 1 : -1})]}
    half3[] scales=[(1,1,1)]
}`).join('\n')}`;

test('instanced skeletons deform the shared mesh with their own animation sources', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({USD, scene, url: 'crowd.usda', buffer: new TextEncoder().encode(source)});
    try {
        await handle.ready();
        for (const time of [1, 3, 2, 1]) {
            await handle.setTime(time);
            for (const [i, name] of ['Left', 'Right'].entries()) {
                const mesh = scene.children.find(o => o.userData.usdPath === `/${name}/Skin`);
                assert.ok(mesh?.visible, name);
                const {position, normal} = mesh.geometry.attributes;
                const sign = i ? 1 : -1;
                const offset = sign * 2 * (time - 1);
                const points = Array.from({length: 3}, (_, index) => new Vector3().fromBufferAttribute(position, index));
                assert.ok(points.some(p => p.distanceTo(new Vector3(offset, 0, 0)) < 1e-4), name);
                const angle = sign * (time - 1) * Math.PI / 2;
                const tip = new Vector3(offset + Math.cos(angle), Math.sin(angle), 0);
                assert.ok(points.some(p => p.distanceTo(tip) < 1e-4), `${name} frame ${time} rotated vertex`);
                const n = new Vector3().fromBufferAttribute(normal, 0);
                assert.ok(n.distanceTo(new Vector3(Math.cos(angle), Math.sin(angle), 0)) < 1e-4,
                    `${name} frame ${time} normal ${n.toArray()}`);
            }
        }
        await handle.editStage(stage => {
            const motion = stage.GetPrimAtPath('/RightMotion'), translations = motion.GetAttribute('translations');
            try { assert.equal(translations.Set([[8, 0, 0]], 1), true); }
            finally { translations.delete(); motion.delete(); }
        });
        const right = scene.children.find(object => object.userData.usdPath === '/Right/Skin');
        assert.equal(right.geometry.boundingBox.min.x, 8, 'editing the current sample updates the skin');
        await handle.readStage(async stage => {
            const skin = stage.GetPrimAtPath('/Left/Skin'), points = skin.GetAttribute('points');
            try { assert.equal(await points.GetNumTimeSamples(), 0, 'rendering preserves the authored rest mesh'); }
            finally { points.delete(); skin.delete(); }
        });
    } finally { await handle.dispose(); }
});

test('a shared material reads the inherited tint on each skinned instance', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({USD, scene, url: 'tints.usda', buffer: new TextEncoder().encode(source)});
    try {
        await handle.ready();
        for (const time of [1, 3, 1]) {
            await handle.setTime(time);
            for (const [name, tint] of [['Left', [1, 0, 0]], ['Right', [0, 1, 0]]]) {
                const mesh = scene.children.find(object => object.userData.usdPath === `/${name}/Skin`);
                const reader = mesh.material.userData.usdPreviewPrimvars.find(binding => binding.input === 'diffuseColor');
                const color = mesh.geometry.getAttribute(reader.attribute);
                assert.equal(color.count, mesh.geometry.getAttribute('position').count);
                for (let i = 0; i < color.count; i++) {
                    assert.deepEqual([color.getX(i), color.getY(i), color.getZ(i)], tint, `${name} at ${time}`);
                }
            }
        }
    } finally { await handle.dispose(); }
});

test('a rig without authored normals shades the moving surface', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const meshWithoutNormals = source
        .replace(/^[ \t]*normal3f\[\] normals=.*$/m, '')
        .replace('points=[(0,0,0),(1,0,0),(0,1,0)]', 'points=[(0,0,0),(1,0,0),(0,0,1)]');
    const handle = await createThreeHydra({
        USD, scene, url: 'surface.usda', buffer: new TextEncoder().encode(meshWithoutNormals),
    });
    try {
        await handle.ready();
        for (const time of [1, 2, 3, 1]) {
            await handle.setTime(time);
            const mesh = scene.children.find(object => object.userData.usdPath === '/Right/Skin');
            const {normal} = mesh.geometry.attributes;
            const angle = (time - 1) * Math.PI / 2;
            const expected = new Vector3(Math.sin(angle), -Math.cos(angle), 0);
            for (let vertex = 0; vertex < normal.count; vertex++) {
                assert.ok(new Vector3().fromBufferAttribute(normal, vertex).distanceTo(expected) < 1e-4);
            }
            assert.equal(normal.count, 3);
        }
    } finally { await handle.dispose(); }
});

test('reactivating a rig restores only its active skinning targets', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({
        USD, scene, url: 'editable-rig.usda',
        buffer: new TextEncoder().encode(source.replaceAll('instanceable=true', 'instanceable=false')),
    });
    try {
        await handle.ready();
        for (const [path, active, visible] of [
            ['/Left/Skin', false, false],
            ['/Left', false, false],
            ['/Left', true, false],
            ['/Left/Skin', true, true],
        ]) {
            await handle.editStage(stage => {
                const prim = stage.GetPrimAtPath(path);
                try { prim.SetActive(active); }
                finally { prim.delete(); }
            });
            await handle.setTime(3);
            const skins = scene.children.filter(object => object.visible && object.userData.usdPath === '/Left/Skin');
            assert.equal(skins.length, Number(visible));
            if (visible) assert.equal(skins[0].geometry.boundingBox.min.x, -5);
        }
    } finally { await handle.dispose(); }
});
