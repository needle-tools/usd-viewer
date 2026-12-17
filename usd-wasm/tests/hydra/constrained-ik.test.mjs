import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Group, Quaternion, Vector3} from 'three';
import {getUsdModule} from '../runtime.mjs';
import {createThreeHydra} from '../../src/create.three.js';
import {createUsdMechanism} from '../../src/physics/createMechanism.js';
import {readUsdPhysics} from '../../src/physics/readPhysics.js';
import {inspectStageSummary} from '../../src/scene/summary.js';

async function open(name) {
    const USD = await getUsdModule({print() {}, printErr() {}});
    const buffer = await readFile(new URL(`../fixtures/simready/${name}.usda`, import.meta.url));
    return createThreeHydra({USD, scene:new Group(), url:`${name}.usda`, buffer});
}

function near(actual, expected, tolerance = .001) {
    assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be within ${tolerance} of ${expected}`);
}

function dragTo(mechanism, path, start, end, normal, assertPose) {
    assert.ok(mechanism.beginDrag(path, start, {screenSpace:!!normal, normal}));
    for (let frame = 1; frame <= 24; frame++) {
        mechanism.moveDrag(start.clone().lerp(end, frame / 24));
        assertPose();
    }
}

test('dragging a USD tool drives both axes and preserves its authored mimic ratio and limits', async () => {
    const handle = await open('coupled-cross-slide');
    let mechanism;
    try {
        mechanism = await createUsdMechanism({handle, dragMode:'point'});
        assert.deepEqual(mechanism.unsupported, []);
        const value = joint => mechanism.getJointValue(`/CrossSlide/${joint}`);
        const summary = await handle.readStage(stage => inspectStageSummary(stage));
        assert.equal(summary.movingParts, 3);
        assert.equal(summary.independentJoints, 2);
        const mimic = mechanism.joints.get('/CrossSlide/Return').data.mimic;
        assert.equal(mimic.joint, '/CrossSlide/Travel');
        assert.equal(mimic.multiplier, -.5);
        near(mimic.offset, 0, 1e-6);
        mechanism.play();
        const path = '/CrossSlide/Tool';
        const start = new Vector3().copy(mechanism.bodies.get(path).body.translation());
        const target = start.clone().add(new Vector3(.3, .25, 0));
        const assertRatio = () => near(value('Return'), -.5 * value('Travel'), 1e-6);
        dragTo(mechanism, path, start, target, undefined, assertRatio);
        near(value('Travel'), .6);
        near(value('Height'), .25);
        for (let frame = 0; frame < 12; frame++) {
            mechanism.moveDrag(target.clone().add(new Vector3(.35, 0, 0)));
            assertRatio();
        }
        near(value('Travel'), .8);
        near(value('Return'), -.4);
        for (let frame = 0; frame < 12; frame++) mechanism.moveDrag(start);
        near(value('Travel'), 0);
        near(value('Height'), 0);
        mechanism.endDrag();
    } finally { mechanism?.dispose(); await handle.dispose(); }
});

for (const coupled of [false, true]) test(`dragging the USD four-bar moves both axes while the loop stays closed (mimic ${coupled})`, async () => {
    const handle = await open('sliding-four-bar');
    let mechanism;
    try {
        const snapshot = await readUsdPhysics(handle, {meshGeometry:false});
        if (coupled) {
            const pivot = snapshot.joints.find(joint => joint.path === '/FourBar/RightPivot');
            pivot.mimic = {joint:'/FourBar/LeftPivot', multiplier:1, offset:0};
        }
        mechanism = await createUsdMechanism({handle, snapshot, dragMode:'point'});
        assert.deepEqual(mechanism.unsupported, []);
        const closures = [...mechanism.joints.values()].filter(j => j.closure);
        assert.equal(closures.length, 1);
        const tool = mechanism.bodies.get('/FourBar/Tool').body;
        const contact = () => new Vector3(.5, 0, 0).applyQuaternion(new Quaternion().copy(tool.rotation())).add(tool.translation());
        const angle = Math.PI / 6;
        const target = new Vector3(-.7 * Math.sin(angle), .7 * Math.cos(angle), .28);
        const assertClosed = () => {
            const p = new Float64Array(3), r = new Float64Array(3);
            closures[0].joint.getClosureError(p, r);
            assert.ok(Math.hypot(...p) < 5e-5, `closure translation ${p}`);
            assert.ok(Math.hypot(...r) < 1e-4, `closure rotation ${r}`);
            if (coupled) near(mechanism.getJointValue('/FourBar/LeftPivot'), mechanism.getJointValue('/FourBar/RightPivot'), 1e-5);
        };
        mechanism.play();
        dragTo(mechanism, '/FourBar/Tool', contact(), target, new Vector3(0, 1, 0), assertClosed);
        assert.ok(contact().distanceTo(target) < .001, `${contact().toArray()} should reach ${target.toArray()}`);
        near(mechanism.getJointValue('/FourBar/Travel'), .28);
        near(mechanism.getJointValue('/FourBar/LeftPivot'), 30, .1);
        near(new Quaternion().copy(tool.rotation()).angleTo(new Quaternion()), 0, .001);
        for (let frame = 0; frame < 20; frame++) {
            mechanism.moveDrag(new Vector3(-.72, .7, .28));
            assertClosed();
        }
        near(mechanism.getJointValue('/FourBar/LeftPivot'), 60, .1);
        for (let frame = 0; frame < 18; frame++) {
            mechanism.moveDrag(new Vector3(0, .7, 0));
            assertClosed();
        }
        near(mechanism.getJointValue('/FourBar/LeftPivot'), 0, .1);
        near(mechanism.getJointValue('/FourBar/Travel'), 0);
        mechanism.endDrag();
    } finally { mechanism?.dispose(); await handle.dispose(); }
});
