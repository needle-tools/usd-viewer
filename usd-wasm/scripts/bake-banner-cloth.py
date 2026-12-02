"""Bake the original cloth panel to evaluated mesh samples."""
import bpy
import json
import sys
from pathlib import Path
from math import cos, pi, radians, sin

out = Path(sys.argv[sys.argv.index('--') + 1])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.frame_end = 48
scene.render.fps = 24
cols, rows = 29, 21
# Vertical folds leave enough slack for the pinned panel to move in the wind.
points = []
for v in range(rows):
    t = v / (rows - 1)
    for u in range(cols):
        s = u / (cols - 1)
        x = (-1.32 + 2.64 * s) * (.93 + .07 * t)
        depth = .095 * cos(s * 6 * pi) * (.2 + .8 * t)
        z = 2.75 - 1.65 * t - .055 * sin(pi * s) * t
        points.append((x, depth, z))
faces = [(v * cols + u, (v + 1) * cols + u, (v + 1) * cols + u + 1, v * cols + u + 1)
         for v in range(rows - 1) for u in range(cols - 1)]
mesh = bpy.data.meshes.new('BannerGrid')
mesh.from_pydata(points, [], faces)
mesh.update()
banner = bpy.data.objects.new('Banner', mesh)
scene.collection.objects.link(banner)
pins = banner.vertex_groups.new(name='Rail')
pins.add(list(range(cols)), 1.0, 'REPLACE')
cloth = banner.modifiers.new('Banner Cloth', 'CLOTH')
cloth.settings.vertex_group_mass = pins.name
cloth.settings.mass = .22
cloth.settings.tension_stiffness = 18
cloth.settings.compression_stiffness = 18
cloth.settings.shear_stiffness = 12
cloth.settings.bending_stiffness = .2
cloth.settings.air_damping = 1.0
cloth.settings.quality = 6
cloth.point_cache.frame_end = 48

bpy.ops.object.effector_add(type='WIND', location=(0,-1.7,1.3))
wind = bpy.context.object
wind.rotation_euler = (radians(-77), radians(-12), 0)
for frame, force in [(1,8),(10,46),(24,94),(36,62),(48,9)]:
    wind.field.strength = force
    wind.field.keyframe_insert(data_path='strength', frame=frame)

samples = {}
for frame in range(1, 49):
    scene.frame_set(frame)
    evaluated = banner.evaluated_get(bpy.context.evaluated_depsgraph_get())
    samples[frame] = [(round(v.co.x,6), round(v.co.z,6), round(-v.co.y,6)) for v in evaluated.data.vertices]
out.write_text(json.dumps({'columns':cols,'rows':rows,'faces':faces,'samples':samples}))
