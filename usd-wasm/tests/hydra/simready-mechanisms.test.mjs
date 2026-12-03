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

test('dragging the steam engine crosshead past either end can reverse without regrabbing', async () => {
    await checkRig('steam-engine', 'SteamEngine', ({mechanism, point, grab}) => {
        const offset = new Vector3(0, .1, .15);
        const contact = () => point('Crosshead', offset);
        const start = contact();
        const center = point('Flywheel').x, rod = .92, crank = .26;
        const nearEnd = center + rod - crank, farEnd = center + rod + crank;
        const left = start.clone().add(new Vector3(-.85, .06, 0));
        const right = start.clone().add(new Vector3(.35, -.06, 0));
        grab('Crosshead', start, Z);
        // A fast reversal can skip the pointer positions outside the stroke.
        for (const [from, to, end] of [[start, left, nearEnd], [start, right, farEnd], [right, left, nearEnd]]) {
            for (let frame = 1; frame <= 85; frame++) {
                mechanism.moveDrag(from.clone().lerp(to, frame / 85));
                assertClosed(mechanism, 1);
            }
            near(contact().x, end, .0003);
        }
        sweep(mechanism, left, start, 70);
        closePoint(contact(), start, .001);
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

test('the orrery keeps the planet and moon ratios through repeated turns and reversal', async () => {
    await checkRig('geared-orrery', 'Orrery', ({mechanism, point, grab, value}) => {
        const center = point('Handwheel'), handle = new Vector3(.77,.08,-.77);
        const initialEarth = point('Earth');
        const assertRates = () => {
            const input = value('Input');
            near(value('MercuryOrbit'), 2.45 * input, .01);
            near(value('EarthOrbit'), input, .01);
            near(value('EarthSpin'), 5 * input, .01);
            near(value('MoonOrbit'), 12 * input, .01);
            near(value('SaturnOrbit'), .24 * input, .01);
        };
        grab('Handwheel', center.clone().add(handle), Y);
        for (const [from, to, step] of [[0, 396, 3], [396, -81, -3]]) {
            for (let angle = from + step; step > 0 ? angle <= to : angle >= to; angle += step) {
                mechanism.moveDrag(handle.clone().applyAxisAngle(Y, radians(angle)).add(center));
                near(value('Input'), angle, .1);
                assertRates();
            }
        }
        mechanism.endDrag();
        const orbit = point('SaturnArm'), start = point('Saturn');
        grab('Saturn', start, Y);
        const delta = 9;
        for (let angle = .5; angle <= delta; angle += .5) {
            mechanism.moveDrag(start.clone().sub(orbit).applyAxisAngle(Y, radians(angle)).add(orbit));
        }
        near(value('Input'), -81 + delta/.24, .12);
        assertRates();
        const earth = initialEarth.clone().applyAxisAngle(Y, radians(value('EarthOrbit')));
        closePoint(point('Earth'), earth, .001);
        const moon = new Vector3(.25,.003,0).applyAxisAngle(Y, radians(value('EarthOrbit') + value('MoonOrbit'))).add(earth);
        closePoint(point('MoonArm', new Vector3(.25,.003,0)), moon, .001);
        mechanism.endDrag();
    });
});

test('the mobile poses a hanging shape through two swivels and keeps the other fork independent', async () => {
    await checkRig('bauhaus-mobile', 'BauhausMobile', ({mechanism, point, grab, joint, value, pose, rotation}) => {
        const contact = () => point('LeftPendant1', new Vector3(0,-.62,0));
        const start = contact();
        pose('Swivel', 13);
        pose('LeftSwivel', -24);
        assert.ok(mechanism.setJointRotation(joint('LeftPendant1Swing'),
            new Quaternion().setFromAxisAngle(Z, radians(21)).toArray()));
        const target = contact();
        mechanism.reset();
        mechanism.play();
        grab('LeftPendant1', start);
        sweep(mechanism, start, target, 50);
        closePoint(contact(), target, .003);
        near(value('RightSwivel'), 0);
        near(value('RightPendant2Swing'), 0);
        const idlePendant = rotation('RightPendant1').angleTo(rotation('RightFork'));
        near(idlePendant, 0);
        const currentSwing = Y.angleTo(Y.clone().applyQuaternion(
            new Quaternion(...mechanism.getJointRotation(joint('LeftPendant1Swing')))));
        assert.ok(currentSwing > .1 && currentSwing < radians(42));
        sweep(mechanism, target, start, 50);
        closePoint(contact(), start, .003);
        mechanism.endDrag();
    });
});

test('the six-axis CNC positions the tool independently of the rotary table', async () => {
    await checkRig('six-axis-cnc', 'CNC', ({mechanism, point, grab, value, pose}) => {
        const cutter = () => point('Spindle', new Vector3(.016,-.338,.009));
        assert.equal([...mechanism.joints.values()].filter(j => j.dof !== null).length, 6);
        const start = cutter();
        pose('CrossTravel', .49);
        pose('RamTravel', -.14);
        pose('BridgeTravel', .42);
        pose('HeadYaw', -24);
        pose('HeadTilt', -31);
        const target = cutter();
        mechanism.reset();
        mechanism.play();
        pose('TableIndex', 77);
        closePoint(cutter(), start);
        grab('Spindle', start);
        sweep(mechanism, start, target, 65);
        closePoint(cutter(), target, .003);
        assert.ok(Math.abs(value('CrossTravel')) > .1 && Math.abs(value('BridgeTravel')) > .1);
        near(value('TableIndex'), 77);
        mechanism.endDrag();
        const beforeTableTurn = cutter();
        const tableAnchor = point('RotaryTable'), tableGrip = point('RotaryTable', new Vector3(.44,.07,0));
        const tableTarget = tableGrip.clone().sub(tableAnchor).applyAxisAngle(Y, radians(21)).add(tableAnchor);
        grab('RotaryTable', tableGrip, Y);
        sweep(mechanism, tableGrip, tableTarget);
        near(value('TableIndex'), 98, .1);
        closePoint(cutter(), beforeTableTurn);
        mechanism.endDrag();
    });
});

test('the printer keeps XY motion, bed travel and paired feed wheels independent', async () => {
    await checkRig('three-axis-printer', 'Printer', ({mechanism, point, grab, value}) => {
        const offset = new Vector3(0,-.25,0), nozzle = () => point('PrintHead', offset);
        const start = nozzle(), target = start.clone().add(new Vector3(-.44,0,.51));
        const bed = point('Bed');
        grab('PrintHead', start);
        sweep(mechanism, start, target);
        closePoint(nozzle(), target, .002);
        near(value('BedZ'), 0);
        mechanism.endDrag();
        const bedTarget = bed.clone().addScaledVector(Y, .37);
        grab('Bed', bed);
        sweep(mechanism, bed, bedTarget);
        near(value('BedZ'), .22);
        closePoint(nozzle(), target, .002);
        mechanism.endDrag();

        const center = point('Feed'), wheel = new Vector3(0,.039,.025);
        const feedTarget = wheel.clone().applyAxisAngle(Z, radians(-57)).add(center);
        grab('Feed', center.clone().add(wheel), Z);
        sweep(mechanism, center.clone().add(wheel), feedTarget);
        near(value('FeedTurn'), -57, .1);
        near(value('IdlerTurn'), 57, .1);
        closePoint(nozzle(), target, .002);
        near(value('BedZ'), .22);
        mechanism.endDrag();
    });
});

test('the crane places cargo using slew, trolley and coupled hoist travel', async () => {
    await checkRig('harbor-crane', 'HarborCrane', ({mechanism, point, grab, pose, value, rotation}) => {
        const cargo = () => point('Cargo', new Vector3(.1,0,.21));
        const start = cargo();
        pose('Slew', -26);
        pose('TrolleyTravel', .45);
        pose('Hoist', .21);
        const target = cargo();
        mechanism.reset();
        mechanism.play();
        grab('Cargo', start);
        sweep(mechanism, start, target, 60);
        closePoint(cargo(), target, .003);
        near(value('Slew'), -26, .1);
        near(value('TrolleyTravel'), .45, .004);
        near(value('Hoist'), .21, .002);
        near(value('InnerTravel'), .75*value('Hoist'));
        near(rotation('Cargo').angleTo(rotation('Spreader')), 0);

        const belowQuay = target.clone().addScaledVector(Y, -2);
        sweep(mechanism, target, belowQuay, 60);
        near(value('Hoist'), -.66);
        near(value('InnerTravel'), -.495);
        assert.ok(point('Cargo').y > .25, 'the container stops above the quay');
        sweep(mechanism, belowQuay, start, 90);
        closePoint(cargo(), start, .003);
        mechanism.endDrag();
    });
});

test('the iris closes six leaves with one drive and opens again when a leaf is dragged', async () => {
    await checkRig('geared-iris', 'Iris', ({mechanism, point, grab, value}) => {
        const center = point('Ring'), handle = new Vector3(.90,.86,.24);
        const radialOffset = new Vector3(.369*Math.cos(radians(-61))-.715, .369*Math.sin(radians(-61)),0);
        const apertureRadius = () => point('Blade1', radialOffset).sub(center).setZ(0).length();
        const assertLeafRatios = () => {
            for (let i = 1; i <= 6; i++) near(value(`Leaf${i}`), -.8*value('ApertureDrive'));
        };
        near(apertureRadius(), .369);
        grab('Ring', center.clone().add(handle), Z);
        for (let angle = 2; angle <= 54; angle += 2) {
            mechanism.moveDrag(center.clone().add(handle.clone().applyAxisAngle(Z, radians(angle))));
            near(value('ApertureDrive'), Math.min(40, angle), .1);
            assertLeafRatios();
        }
        assert.ok(apertureRadius() < .20);
        mechanism.endDrag();

        const leaf = 'Blade1', pivot = point(leaf), contact = point(leaf, radialOffset);
        grab(leaf, contact, Z);
        for (let angle = 1; angle <= 32; angle++) {
            mechanism.moveDrag(contact.clone().sub(pivot).applyAxisAngle(Z, radians(angle)).add(pivot));
            near(value('Leaf1'), -32 + angle, .1);
            assertLeafRatios();
        }
        near(apertureRadius(), .369);
        mechanism.endDrag();
    });
});
