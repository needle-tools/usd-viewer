import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Group, Matrix4, Vector3} from 'three';
import {getUsdModule} from '../runtime.mjs';
import {createThreeHydra} from '../../src/create.three.js';

test('sparse point and curve keys evaluate velocities and acceleration when seeking', async () => {
    const buffer = await readFile(new URL('../fixtures/coverage/usd-lessons/velocity-motion.usda', import.meta.url));
    const USD = await getUsdModule();
    const scene = new Group();
    const handle = await createThreeHydra({USD, scene, buffer, url: 'velocity-motion.usda'});
    try {
        await handle.ready();
        const bead = scene.getObjectByName('Bead');
        const marker = scene.getObjectByName('FallingMarker');
        assert.ok(bead?.isInstancedMesh && marker?.geometry, 'both primitives render');
        async function check(time, beadX, beadY, markerY) {
            await handle.setTime(time);
            const matrix = new Matrix4();
            bead.getMatrixAt(0, matrix);
            const position = new Vector3().setFromMatrixPosition(matrix);
            marker.geometry.computeBoundingBox();
            const markerCenter = marker.geometry.boundingBox.getCenter(new Vector3());
            assert.ok(Math.abs(position.x - beadX) < 1e-5, `bead X at ${time}: ${position.x}`);
            assert.ok(Math.abs(position.y - beadY) < 1e-5, `bead Y at ${time}: ${position.y}`);
            assert.ok(Math.abs(markerCenter.y - markerY) < 1e-5, `marker Y at ${time}: ${markerCenter.y}`);
        }

        // The stage runs at 32 time codes per second, regardless of its display FPS.
        await check(1, -2, 0.3, 1.85);
        await check(17, -1, 1.3, 1.1);
        await check(33, -2, 0.3, 1.85);
        await check(9, -1.5, 1.05, 1.475);
        await check(1, -2, 0.3, 1.85);
    } finally {
        await handle.dispose();
    }
});
