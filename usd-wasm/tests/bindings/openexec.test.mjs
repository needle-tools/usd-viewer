import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { getUsdModule } from '../runtime.mjs';

test('a headless request computes keys together and isolates temporary overrides', async () => {
    const USD = await getUsdModule();
    const file = 'exec-beacon.usda';
    const bytes = await readFile(new URL('../fixtures/coverage/openexec/beacon.usda', import.meta.url));
    USD.FS_createDataFile('/tmp', file, bytes, true, true, false);
    const stage = await USD.OpenStage('/tmp/' + file);
    const system = new USD.ExecUsdSystem(stage);
    const builtins = USD.GetExecBuiltinComputations();
    const intensity = '/World/Beacon.inputs:intensity';
    const request = system.BuildRequest([
        intensity,
        { path: intensity, computation: builtins.computeResolvedValue },
        { path: '/World', computation: 'computeLocalToWorldTransform' },
        { path: '/', computation: builtins.computeTime },
        { path: intensity, computation: builtins.computePath },
    ]);
    try {
        assert.equal(request.IsValid(), true);
        await request.Prepare();
        system.ChangeTime(24);
        const [computed, authored, matrix, time, path] = await request.Compute();
        assert.equal(computed, 120);
        assert.equal(authored, 1);
        assert.deepEqual(time, { timeCode: 24, splineFlags: 0 });
        assert.equal(path, intensity);
        assert.deepEqual(matrix, [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]);
        const override = { path: '/World/Console.power', type: 'float', value: 40 };
        assert.equal((await request.ComputeWithOverrides([override]))[0], 40);
        assert.equal((await request.Compute())[0], 120);
        system.ChangeTime(0);
        assert.equal((await request.Compute())[0], 1);
        const consolePrim = stage.GetPrimAtPath('/World/Console');
        const power = consolePrim.GetAttribute('power');
        try { assert.equal(power.Set(7, 0), true); }
        finally { power.delete(); consolePrim.delete(); }
        assert.equal((await request.Compute())[0], 7);
        assert.throws(() => system.BuildRequest(['/World/Missing.power']), /No OpenExec provider/);
        system.delete();
        assert.equal((await request.Compute())[0], 7);
        const target = stage.GetPrimAtPath('/World/Beacon');
        try { assert.equal(await target.SetActive(false), true); }
        finally { target.delete(); }
        assert.equal(request.IsValid(), false);
        await assert.rejects(request.Compute(), /expired/);
    } finally {
        request.delete();
        if (!system.isDeleted()) system.delete();
        USD.ReleaseStage(stage);
        USD.FS_unlink('/tmp/' + file);
    }
});
