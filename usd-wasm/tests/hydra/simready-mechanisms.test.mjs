import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Group, Quaternion, Vector3} from 'three';
import {getUsdModule} from '../runtime.mjs';
import {createThreeHydra} from '../../src/create.three.js';
import {createUsdMechanism} from '../../src/physics/createMechanism.js';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const radians = degrees => degrees * Math.PI / 180;

function near(actual, expected, tolerance = .001) {
    assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be within ${tolerance} of ${expected}`);
}

function closePoint(actual, expected, tolerance = .001) {
    assert.ok(actual.distanceTo(expected) < tolerance, `${actual.toArray()} should reach ${expected.toArray()}`);
}

async function checkRig(name, root, check) {
    const USD = await getUsdModule({print() {}, printErr() {}});
    const buffer = await readFile(new URL(`../fixtures/simready/${name}.usda`, import.meta.url));
    const handle = await createThreeHydra({USD, scene:new Group(), url:`${name}.usda`, buffer});
    let mechanism;
    try {
        mechanism = await createUsdMechanism({handle, dragMode:'point'});
        assert.deepEqual(mechanism.unsupported, []);
        const path = body => `/${root}/${body}`;
        const joint = name => `/${root}/Joints/${name}`;
        const body = name => mechanism.bodies.get(path(name)).body;
        const value = name => mechanism.getJointValue(joint(name));
        const rotation = name => new Quaternion().copy(body(name).rotation());
        const point = (name, offset = new Vector3()) => offset.clone().applyQuaternion(rotation(name)).add(body(name).translation());
        const pose = (name, angle) => assert.ok(mechanism.setJointValue(joint(name), angle));
        const grab = (name, at, normal) => assert.ok(mechanism.beginDrag(path(name), at, {normal, screenSpace:!!normal}));
        mechanism.play();
        await check({mechanism, body, joint, value, rotation, point, pose, grab});
    } finally { mechanism?.dispose(); await handle.dispose(); }
}

function assertClosed(mechanism, count) {
    const closures = [...mechanism.joints.values()].filter(j => j.closure);
    assert.equal(closures.length, count);
    for (const {joint} of closures) {
        const position = new Float64Array(3), rotation = new Float64Array(3);
        joint.getClosureError(position, rotation);
        assert.ok(Math.hypot(...position) * mechanism.metersPerUnit < 5e-5, `open position ${position}`);
        assert.ok(Math.hypot(...rotation) < 1e-4, `open angle ${rotation}`);
    }
}

function sweep(mechanism, start, target, frames = 36) {
    for (let frame = 1; frame <= frames; frame++) mechanism.moveDrag(start.clone().lerp(target, frame / frames));
}

test('steam engine crosses both slider-crank dead centres without opening the linkage', async () => {
    await checkRig('steam-engine', 'SteamEngine', ({mechanism, point, grab, value}) => {
        const center = point('Flywheel'), handle = new Vector3(.53, 0, .04);
        grab('Flywheel', center.clone().add(handle), Z);
        const crank = .26, rod = .92, phase = radians(28);
        for (let angle = 2; angle <= 380; angle += 2) {
            const pointer = handle.clone().applyAxisAngle(Z, radians(angle)).add(center);
            mechanism.moveDrag(pointer);
            assertClosed(mechanism, 1);
            near(value('Crank'), angle, .15);
            const theta = radians(angle) + phase;
            const expected = center.x + crank * Math.cos(theta) + Math.sqrt(rod**2 - (crank * Math.sin(theta))**2);
            near(point('Crosshead').x, expected);
        }
        mechanism.endDrag();
    });
});

test('dragging the input or either wheel preserves the open differential ratios', async () => {
    await checkRig('open-differential', 'Differential', ({mechanism, point, pose, grab, value, rotation}) => {
        const handle = new Vector3(0, .22, .30), pinion = point('Pinion');
        grab('Pinion', pinion.clone().add(handle), Z);
        for (let angle = 2; angle <= 90; angle += 2) {
            mechanism.moveDrag(handle.clone().applyAxisAngle(Z, radians(angle)).add(pinion));
            near(value('Input'), angle, .1);
        }
        mechanism.endDrag();
        near(value('Ring'), -54);
        for (const axle of ['LeftAxle', 'RightAxle']) {
            near(rotation(axle).angleTo(new Quaternion().setFromAxisAngle(X, radians(-54))), 0);
        }
        near(value('UpperSpider'), 0);
        near(value('LowerSpider'), 0);
        pose('LeftSplit', 35);
        near(value('RightSplit'), -35);
        near(value('UpperSpider'), 52.5);
        near(value('LowerSpider'), -52.5);
        near(rotation('LeftAxle').angleTo(new Quaternion().setFromAxisAngle(X, radians(-19))), 0);
        near(rotation('RightAxle').angleTo(new Quaternion().setFromAxisAngle(X, radians(-89))), 0);
        for (const [axle, offset] of [['RightAxle', .09], ['LeftAxle', -.09]]) {
            const lug = new Vector3(offset, .24, 0);
            const center = point(axle), grip = point(axle, lug);
            const target = grip.clone().sub(center).applyAxisAngle(X, .45).add(center);
            grab(axle, grip, X);
            sweep(mechanism, grip, target);
            closePoint(point(axle, lug), target);
            near(value('RightSplit'), -value('LeftSplit'));
            near(value('Ring'), -.6 * value('Input'));
            near(value('UpperSpider'), 1.5 * value('LeftSplit'));
            near(value('LowerSpider'), -1.5 * value('LeftSplit'));
            mechanism.endDrag();
        }
    });
});

test('the seven-joint inspection arm recovers after reaching for an impossible target', async () => {
    await checkRig('inspection-arm', 'InspectionArm', ({mechanism, point, pose, grab}) => {
        const grip = new Vector3(.23, -.025, .02);
        const contact = () => point('CameraHead', grip);
        const start = contact();
        for (const [joint, value] of [['BaseYaw', 18], ['ShoulderPitch', -12], ['ElbowPitch', 16],
            ['ForearmRoll', 12], ['Extension', .25], ['ToolRoll', -13], ['ToolPitch', 14]]) pose(joint, value);
        const reachable = contact();
        mechanism.reset();
        mechanism.play();
        assert.equal([...mechanism.joints.values()].filter(j => j.dof !== null).length, 7);
        grab('CameraHead', start);
        sweep(mechanism, start, reachable, 75);
        closePoint(contact(), reachable, .004);
        const outside = reachable.clone().add(new Vector3(2, 1, -.62));
        sweep(mechanism, reachable, outside, 60);
        assert.ok(contact().distanceTo(outside) > .5, 'the arm stays within reach');
        sweep(mechanism, outside, reachable, 95);
        closePoint(contact(), reachable, .004);
        mechanism.endDrag();
    });
});

test('the centimetre gantry follows a two-axis pendant drag and preserves its spherical limit', async () => {
    await checkRig('spherical-gantry', 'Gantry', ({mechanism, point, grab, joint, value, rotation}) => {
        const grip = new Vector3(8.5, -25, 0);
        const start = point('Pendant', grip), target = start.clone().add(new Vector3(30, 15, 0));
        const swing = () => Y.angleTo(Y.clone().applyQuaternion(rotation('Pendant')));
        near(mechanism.metersPerUnit, .01, 1e-6);
        grab('Pendant', start, Z);
        sweep(mechanism, start, target, 65);
        closePoint(point('Pendant', grip).setZ(target.z), target, .1);
        assert.ok(value('Rail') < -10, 'the reversed rail contributes to horizontal motion');
        assert.ok(value('Lift') > 10, 'the hoist contributes to vertical motion');
        const outside = target.clone().add(new Vector3(100, 8, 0));
        for (let frame = 1; frame <= 65; frame++) {
            mechanism.moveDrag(target.clone().lerp(outside, frame / 65));
            assert.ok(swing() <= radians(32) + 1e-5, 'the solved joint stays inside its swing cone');
        }
        near(value('Rail'), -74, .1);
        near(swing(), radians(32), .01);
        sweep(mechanism, outside, target, 65);
        closePoint(point('Pendant', grip).setZ(target.z), target, .1);
        mechanism.endDrag();
        assert.ok(mechanism.setJointRotation(joint('Swivel'), new Quaternion().setFromAxisAngle(Z, radians(70)).toArray()));
        near(swing(), radians(32));
    });
});

test('reduction gearbox propagates the final stop through two offset mimic gears', async () => {
    await checkRig('reduction-gearbox', 'Gearbox', ({mechanism, value, pose, point, grab}) => {
        near(value('Intermediate'), 30);
        near(value('Output'), 0);
        pose('Input', 700);
        near(value('Input'), 520);
        near(value('Intermediate'), -230);
        near(value('Output'), 130);
        pose('Input', -700);
        near(value('Input'), -520);
        near(value('Intermediate'), 290);
        near(value('Output'), -130);
        mechanism.reset();
        mechanism.play();
        const center = point('OutputShaft'), offset = new Vector3(0, .48, 0);
        grab('OutputShaft', center.clone().add(offset), Z);
        for (let angle = 1; angle <= 120; angle++) {
            const pointer = center.clone().add(offset.clone().applyAxisAngle(Z, radians(angle)));
            mechanism.moveDrag(pointer);
            near(value('Output'), angle, .1);
            near(value('Intermediate'), 30 - .5 * value('Input'));
        }
        near(value('Input'), 480, .4);
        mechanism.endDrag();
    });
});

test('the two scissor lift loops close while the platform rises, stops and lowers', async () => {
    await checkRig('scissor-lift', 'ScissorLift', ({mechanism, point, grab, rotation}) => {
        const grip = new Vector3(.65,.22,.07);
        const start = point('Platform', grip), high = start.clone().addScaledVector(Y, .57);
        grab('Platform', start, Z);
        for (let frame = 1; frame <= 65; frame++) {
            mechanism.moveDrag(start.clone().lerp(high, frame / 65));
            assertClosed(mechanism, 2);
        }
        closePoint(point('Platform', grip), high, .002);
        near(rotation('Platform').angleTo(new Quaternion()), 0);
        sweep(mechanism, high, high.clone().addScaledVector(Y, .4));
        assertClosed(mechanism, 2);
        assert.ok(point('Platform', grip).y < high.y + .15, 'the lift stops within its arm length');
        sweep(mechanism, high, start, 70);
        assertClosed(mechanism, 2);
        closePoint(point('Platform', grip), start, .002);
        mechanism.endDrag();
    });
});
