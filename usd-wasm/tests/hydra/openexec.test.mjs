import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { createThreeHydra } from '../../src/create.three.js';
import { getUsdModule } from '../runtime.mjs';
import { previewTransfer } from '../fixtures/coverage/openexec/preview-transfer.mjs';

async function openLesson(name, check) {
    const USD = await getUsdModule();
    const scene = new Group();
    const url = `${name}.usda`;
    const buffer = await readFile(new URL(`../fixtures/coverage/openexec/${url}`, import.meta.url));
    const handle = await createThreeHydra({ USD, scene, url, buffer });
    try {
        await handle.ready();
        const position = path => {
            const object = scene.getObjectByProperty('name', path.split('/').at(-1));
            assert.equal(object?.userData.usdPath, path);
            return object.getWorldPosition(new Vector3());
        };
        await check(handle, position, scene, USD);
    } finally {
        await handle.dispose();
    }
}

function near(actual, expected) {
    assert.ok(actual.distanceTo(new Vector3(...expected)) < 0.0001,
        `expected ${expected}, received ${actual.toArray()}`);
}

test('a connected translation follows two attribute links, its parent, and stage edits', async () => {
    await openLesson('signal-rail', async (handle, position) => {
        const shoe = '/World/Mount/Carriage/Shoe';
        for (const [frame, x] of [[0, -1.65], [24, 1.95], [12, .15], [0, -1.65]]) {
            await handle.setTime(frame);
            near(position(shoe), [x, -.2, .12]);
        }
        await handle.editStage(stage => {
            const controls = stage.GetPrimAtPath('/World/Controls');
            const signal = controls.GetAttribute('Signal');
            try { assert.equal(signal.Set([1, 0, 0], 0), true); }
            finally { signal.delete(); controls.delete(); }
        });
        near(position(shoe), [1.15, -.2, .12]);
    });
});

test('the dial reads a computed FK output while its authored hand matrix stays at rest', async () => {
    await openLesson('tide-dial', async (handle, position, _scene, USD) => {
        const angle = 65 * Math.PI / 180;
        await handle.setTime(12);
        near(position('/World/Hand/Needle'), [-.67 * Math.sin(angle), .67 * Math.cos(angle), .23]);
        await handle.readStage(async stage => {
            const hand = stage.GetPrimAtPath('/World/Hand');
            const op = hand.GetAttribute('xformOp:transform');
            const system = new USD.ExecUsdSystem(stage);
            const request = system.BuildRequest([
                { path: '/World/Drive', computation: 'forwardCompute' },
                '/World/Drive.out:space',
            ]);
            try {
                assert.equal(await op.GetNumTimeSamples(), 0);
                system.ChangeTime(12);
                const [controller, output] = await request.Compute();
                assert.deepEqual(controller['out:space'], output);
                assert.ok(Math.abs(output[0][0] - Math.cos(angle)) < 1e-5);
            } finally { request.delete(); system.delete(); op.delete(); hand.delete(); }
        });
    });
});

test('the child controller inherits the animated parent space and preserves its rest offset', async () => {
    await openLesson('desk-lamp', async (handle, position) => {
        const hinge = '/World/Forearm/Hinge', boom = '/World/Forearm/Boom';
        near(position(hinge), [-1.25, .65, .18]);
        await handle.setTime(24);
        const shoulder = -32 * Math.PI / 180, elbow = 25 * Math.PI / 180;
        const x = -1.25 - 1.6 * Math.sin(shoulder), y = -.95 + 1.6 * Math.cos(shoulder);
        near(position(hinge), [x, y, .18]);
        near(position(boom), [x + .9 * Math.cos(elbow), y + .9 * Math.sin(elbow), 0]);
    });
});

test('light color and intensity follow console signals on playback, rewind and edit', async () => {
    await openLesson('beacon', async (handle, _position, scene) => {
        const light = scene.getObjectByName('Beacon');
        assert.ok(light?.isPointLight);
        await handle.setTime(0);
        const dim = light.intensity;
        assert.ok(dim > 0);
        assert.ok(Math.abs(light.color.g - .12) < 1e-5);
        await handle.setTime(24);
        assert.ok(Math.abs(light.intensity / dim - 120) < 1e-4);
        assert.ok(Math.abs(light.color.b - 1) < 1e-5);
        await handle.setTime(0);
        assert.equal(light.intensity, dim);
        await handle.editStage(stage => {
            const consolePrim = stage.GetPrimAtPath('/World/Console');
            const power = consolePrim.GetAttribute('power');
            try { assert.equal(power.Set(10, 0), true); }
            finally { power.delete(); consolePrim.delete(); }
        });
        assert.ok(Math.abs(light.intensity / dim - 10) < 1e-4);
    });
});

test('a joint scope places its children in posed world space under a translated parent', async () => {
    const USD = await getUsdModule();
    const scene = new Group();
    const source = `#usda 1.0
def Xform "Mount" {
    double3 xformOp:translate = (10, 0, 0)
    uniform token[] xformOpOrder = ["xformOp:translate"]
    def IrJointScope "Joint" {
        matrix4d posed:space.connect = </Control.world>
        def Cube "Marker" {
            double3 xformOp:translate = (0, 1, 0)
            uniform token[] xformOpOrder = ["xformOp:translate"]
        }
    }
}
def Scope "Control" {
    custom matrix4d world = ((1,0,0,0),(0,1,0,0),(0,0,1,0),(2,3,0,1))
}
`;
    const handle = await createThreeHydra({ USD, scene, url: 'joint-scope.usda',
        buffer: new TextEncoder().encode(source) });
    try {
        await handle.ready();
        near(scene.getObjectByName('Marker').getWorldPosition(new Vector3()), [2, 4, 0]);
    } finally { await handle.dispose(); }
});

test('the capsule changes carriers at the dock and inverse previews change only the selected drive', async () => {
    await openLesson('magnetic-transfer', async (handle, position, _scene, USD) => {
        const capsule = '/World/Payload/Capsule';
        for (const [frame, x] of [[0, -2], [12, 0], [24, 2], [36, 0], [48, -2], [18, 1]]) {
            await handle.setTime(frame);
            near(position(capsule), [x, 0, .23]);
        }
        for (const [frame, drive, target, original] of [[0, 'AmberDrive', 0, -2], [24, 'MintDrive', 1.25, 2]]) {
            await handle.setTime(frame);
            const { edits, preview } = await handle.readStage(stage => previewTransfer(USD, stage, frame, target));
            assert.deepEqual(edits, [{ path: '/World/' + drive + '.in:tx', type: 'double', value: target }]);
            assert.deepEqual(preview[3], [target, 0, 0, 1]);
            near(position(capsule), [original, 0, .23]);
        }
    });
});
