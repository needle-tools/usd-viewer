"""Bake the smoke fixture using Blender's Mantaflow gas solver.

Run with Blender in background mode. Pass an empty cache directory and an
output directory after the argument separator. The first 24 frames warm up.
"""
import json
from pathlib import Path
import sys

import bpy
import openvdb

WARMUP = 24
FRAMES = 40
FPS = 24
DOMAIN_CENTER = (0, 0, 3.8)
DOMAIN_SIZE = (5, 5, 7.6)


def bake(cache):
    cache.mkdir(parents=True, exist_ok=True)
    if any(cache.iterdir()):
        raise ValueError(f'Choose an empty cache directory: {cache}')

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = WARMUP + FRAMES

    bpy.ops.mesh.primitive_cube_add(size=1, location=DOMAIN_CENTER)
    domain = bpy.context.object
    domain.name = 'Plume domain'
    domain.dimensions = DOMAIN_SIZE
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    modifier = domain.modifiers.new('Gas simulation', 'FLUID')
    modifier.fluid_type = 'DOMAIN'
    settings = modifier.domain_settings
    settings.domain_type = 'GAS'
    settings.resolution_max = 48
    settings.use_adaptive_domain = False
    settings.use_noise = False
    settings.vorticity = .62
    settings.use_dissolve_smoke = True
    settings.dissolve_speed = 38
    settings.cache_directory = str(cache.resolve())
    settings.cache_type = 'ALL'
    settings.cache_data_format = 'OPENVDB'
    settings.openvdb_cache_compress_type = 'ZIP'
    settings.cache_frame_start = scene.frame_start
    settings.cache_frame_end = scene.frame_end
    settings.use_collision_border_top = False

    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=.43, location=(0,0,.62))
    emitter = bpy.context.object
    emitter.name = 'Smoke source'
    modifier = emitter.modifiers.new('Smoke inflow', 'FLUID')
    modifier.fluid_type = 'FLOW'
    inflow = modifier.flow_settings
    inflow.flow_type = 'SMOKE'
    inflow.flow_behavior = 'INFLOW'
    inflow.temperature = 1.8
    inflow.surface_distance = 1.1
    inflow.use_initial_velocity = True
    for frame, x, y, density in [
        (1,-.65,.35,.85), (16,.75,-.3,1), (29,1.3,.25,.65),
        (44,-.8,-.4,1), (58,-1.2,.3,.7), (64,.5,.1,.95),
    ]:
        inflow.velocity_coord = (x,y,2.4)
        inflow.density = density
        inflow.keyframe_insert(data_path='velocity_coord', frame=frame)
        inflow.keyframe_insert(data_path='density', frame=frame)

    bpy.ops.object.effector_add(type='TURBULENCE', location=(0,0,2.6))
    turbulence = bpy.context.object
    turbulence.field.strength = 1.4
    turbulence.field.size = 1.0
    turbulence.field.seed = 7

    scene.frame_set(scene.frame_start)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = domain
    domain.select_set(True)
    with bpy.context.temp_override(active_object=domain, object=domain):
        result = bpy.ops.fluid.bake_all()
    if 'FINISHED' not in result:
        raise RuntimeError(f'Fluid bake failed: {result}')


def export_density(cache, output):
    output.mkdir(parents=True, exist_ok=True)
    origin = tuple(center - size / 2 for center, size in zip(DOMAIN_CENTER, DOMAIN_SIZE))
    bounds = [[float('inf')] * 3, [-float('inf')] * 3]
    frames = []
    for frame in range(1, FRAMES + 1):
        source = cache / 'data' / f'fluid_data_{WARMUP + frame:04d}.vdb'
        density = openvdb.read(str(source), 'density')
        # Mantaflow measures cache positions from the domain corner.
        transform = density.transform
        transform.postTranslate(origin)
        density.transform = transform
        density.saveFloatAsHalf = True
        low, high = density.evalActiveVoxelBoundingBox()
        if any(a > b for a, b in zip(low, high)):
            raise RuntimeError(f'Density grid is empty at frame {frame}')
        for side, corner, offset, combine in ((0, low, -.5, min), (1, high, .5, max)):
            world = transform.indexToWorld(tuple(value + offset for value in corner))
            bounds[side] = [combine(a,b) for a,b in zip(bounds[side],world)]
        name = f'density_{frame:04d}.vdb'
        openvdb.write(str(output / name), grids=[density])
        frames.append(name)
    (output / 'sequence.json').write_text(json.dumps({
        'framesPerSecond': FPS, 'bounds': bounds, 'frames': frames,
    }, indent=2) + '\n')


if __name__ == '__main__':
    cache, output = map(Path, sys.argv[sys.argv.index('--') + 1:])
    bake(cache)
    export_density(cache, output)
