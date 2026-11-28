// Run with magnetic-transfer.usda open. Move the capsule to a target X for one
// evaluation and find out which carrier input would have to change.
export async function previewTransfer(USD, stage, frame, targetX) {
    const system = new USD.ExecUsdSystem(stage);
    const output = '/World/Selector.out:space';
    const inputs = ['/World/AmberDrive.in:tx', '/World/MintDrive.in:tx'];
    const forward = system.BuildRequest([output]);
    const inverse = system.BuildRequest(inputs.map(path => ({ path, computation: 'computeDesiredValue' })));
    try {
        system.ChangeTime(frame);
        const [pose] = await forward.Compute();
        const target = structuredClone(pose);
        target[3][0] = targetX;
        const goal = { path: output, computation: 'explicitDesiredValue', type: 'matrix4d', value: target };
        const translations = await inverse.ComputeWithOverrides([goal]);

        // Only the selected branch receives a desired value. Zero is a valid translation.
        const edits = inputs.flatMap((path, i) => translations[i] === undefined
            ? [] : [{ path, type: 'double', value: translations[i] }]);
        const [preview] = await forward.ComputeWithOverrides(edits);
        return { edits, preview };
    } finally {
        inverse.delete();
        forward.delete();
        system.delete();
    }
}
