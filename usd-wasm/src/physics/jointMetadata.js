/** Read the reference joint targets from applied PhysX mimic schemas. */
export function readPhysxMimicTargets(prim, schemas = prim.GetMetadata('apiSchemas') || []) {
  const targets = {};
  for (const schema of schemas) {
    const axis = /^PhysxMimicJointAPI:(rot[XYZ])$/.exec(schema)?.[1];
    if (!axis) continue;
    const name = `physxMimicJoint:${axis}:referenceJoint`;
    const relationship = prim.GetRelationship(name);
    let paths;
    try {
      if (!relationship.IsValid()) continue;
      paths = relationship.GetTargets();
      if (paths.size()) targets[name] = Array.from({length: paths.size()}, (_, i) => String(paths.get(i)));
    } finally {
      paths?.delete?.();
      relationship.delete?.();
    }
  }
  return targets;
}

/** Populate the physics snapshot from composed USD values. */
export async function readJointMetadata(handle, snapshot) {
  const time = handle.getTime?.();
  await handle.readStage(async stage => {
    for (const [index, joint] of (snapshot.joints || []).entries()) {
      if (joint.type !== 'prismatic' && joint.type !== 'revolute') continue;
      const prim = stage.GetPrimAtPath(joint.path);
      try {
        const targets = readPhysxMimicTargets(prim);
        const names = Object.keys(targets);
        if (!names.length) continue;

        const values = {};
        for (const name of names) {
          const prefix = name.slice(0, -'referenceJoint'.length);
          for (const field of ['gearing', 'offset']) {
            const property = prefix + field;
            const attribute = prim.GetAttribute(property);
            try {
              if (attribute.IsValid()) values[property] = await attribute.Get(time);
            } finally {
              attribute.delete?.();
            }
          }
        }
        const {decodeUsdJointMetadata} = await import('@needle-tools/simready/usd');
        snapshot.joints[index] = {...joint, mimic: decodeUsdJointMetadata(values, targets)};
      } finally {
        prim.delete?.();
      }
    }
  });
}
