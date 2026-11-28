// Run against a custom runtime in Node or import from a browser with the viewer's import map.
import { Group, Vector3 } from 'three';
import { createThreeHydra } from '../../src/create.three.js';

export async function checkBalance(USD, buffer) {
    const scene = new Group();
    const handle = await createThreeHydra({ USD, scene, url: 'balance.usda', buffer });
    let system, request;
    try {
        await handle.ready();
        await handle.readStage(stage => {
            system = new USD.ExecUsdSystem(stage);
            request = system.BuildRequest(['/Scale.balance:torque', '/Scale/Beam.xformOp:rotateZ']);
        });
        const weight = scene.getObjectByName('RightWeight');
        if (!weight) throw new Error('The right weight is missing from the Hydra scene');
        async function check(frame, expectedTorque, expectedAngle) {
            await handle.setTime(frame);
            system.ChangeTime(frame);
            const [torque, angle] = await request.Compute();
            near(torque, expectedTorque);
            near(angle, expectedAngle);
            // The centre of the right weight is (1, 0.17, 0) relative to the pivot.
            const radians = expectedAngle * Math.PI / 180;
            const position = weight.getWorldPosition(new Vector3());
            near(position.x, Math.cos(radians) - 0.17 * Math.sin(radians));
            near(position.y, 0.8 + Math.sin(radians) + 0.17 * Math.cos(radians));
            console.log(`Frame ${frame}: ${torque} N m, ${angle} degrees, right weight y=${position.y}`);
        }
        await check(0, 0, 0);
        await check(24, -9.81, -19.62);
        await handle.editStage(stage => {
            const scale = stage.GetPrimAtPath('/Scale');
            const mass = scale.GetAttribute('balance:rightMass');
            try {
                if (!mass.Set(0.5, 24)) throw new Error('Could not edit the right mass');
            } finally { mass.delete(); scale.delete(); }
        });
        await check(24, 4.905, 9.81);
        await check(0, 0, 0);
    } finally {
        request?.delete();
        system?.delete();
        await handle.dispose();
    }
}

function near(actual, expected) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > 1e-5) {
        throw new Error(`Expected ${expected}, received ${actual}`);
    }
}
