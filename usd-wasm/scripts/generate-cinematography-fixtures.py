#!/usr/bin/env python3
"""Author the camera and lighting studies with native OpenUSD Python."""
import math
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

OUT = Path(__file__).resolve().parents[1] / 'tests/fixtures/coverage/cinematography'
WORLD = '/World'
FRAMES = range(1, 98, 4)


class Set:
    def __init__(self, filename):
        self.path = OUT / filename
        self.stage = Usd.Stage.CreateInMemory()
        self.stage.SetDefaultPrim(UsdGeom.Xform.Define(self.stage, WORLD).GetPrim())
        UsdGeom.SetStageUpAxis(self.stage, UsdGeom.Tokens.y)
        UsdGeom.SetStageMetersPerUnit(self.stage, 1)
        for name in ('Set', 'Looks', 'Lights', 'Cameras'):
            UsdGeom.Scope.Define(self.stage, f'{WORLD}/{name}')

    def timeline(self):
        self.stage.SetStartTimeCode(1)
        self.stage.SetEndTimeCode(97)
        self.stage.SetTimeCodesPerSecond(24)
        self.stage.SetFramesPerSecond(24)

    def material(self, name, color, roughness=.48, metal=0, glow=None):
        path = f'{WORLD}/Looks/{name}'
        material = UsdShade.Material.Define(self.stage, path)
        shader = UsdShade.Shader.Define(self.stage, f'{path}/Surface')
        shader.CreateIdAttr('UsdPreviewSurface')
        shader.CreateInput('diffuseColor', Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*color))
        shader.CreateInput('roughness', Sdf.ValueTypeNames.Float).Set(roughness)
        shader.CreateInput('metallic', Sdf.ValueTypeNames.Float).Set(metal)
        if glow is not None:
            shader.CreateInput('emissiveColor', Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*glow))
        material.CreateSurfaceOutput().ConnectToSource(shader.CreateOutput('surface', Sdf.ValueTypeNames.Token))
        return material

    def place(self, shape, name, at, material, scale=(1, 1, 1), rotation=None):
        prim = shape.Define(self.stage, f'{WORLD}/Set/{name}')
        prim.AddTranslateOp().Set(Gf.Vec3d(*at))
        if rotation is not None:
            prim.AddRotateXYZOp().Set(Gf.Vec3f(*rotation))
        if scale != (1, 1, 1):
            prim.AddScaleOp().Set(Gf.Vec3f(*scale))
        UsdShade.MaterialBindingAPI.Apply(prim.GetPrim()).Bind(material)
        return prim

    def block(self, name, at, size, material, rotation=None):
        self.place(UsdGeom.Cube, name, at, material, size, rotation).CreateSizeAttr(1)

    def cylinder(self, name, at, radius, length, material, axis='Y'):
        prim = self.place(UsdGeom.Cylinder, name, at, material)
        prim.CreateAxisAttr(axis)
        prim.CreateRadiusAttr(radius)
        prim.CreateHeightAttr(length)
        prim.CreateExtentAttr(prim.ComputeExtent(Usd.TimeCode.Default()))

    def sphere(self, name, at, radius, material, scale=(1, 1, 1)):
        prim = self.place(UsdGeom.Sphere, name, at, material, scale)
        prim.CreateRadiusAttr(radius)
        prim.CreateExtentAttr([Gf.Vec3f(-radius), Gf.Vec3f(radius)])

    def camera(self, name, eye, aim, focal, gate=(36, 24), up=(0, 1, 0), orthographic=False):
        cam = UsdGeom.Camera.Define(self.stage, f'{WORLD}/Cameras/{name}')
        cam.CreateHorizontalApertureAttr(gate[0])
        cam.CreateVerticalApertureAttr(gate[1])
        cam.CreateClippingRangeAttr(Gf.Vec2f(.1, 160))
        if orthographic:
            cam.CreateProjectionAttr(UsdGeom.Tokens.orthographic)
        else:
            cam.CreateFocalLengthAttr(focal)
        op = cam.AddTransformOp()
        op.Set(look_at(eye, aim, up))
        return cam, op

    def distant(self, name, angles, intensity, color):
        lamp = UsdLux.DistantLight.Define(self.stage, f'{WORLD}/Lights/{name}')
        lamp.CreateNormalizeAttr(True)
        lamp.CreateIntensityAttr(intensity)
        lamp.CreateColorAttr(Gf.Vec3f(*color))
        lamp.AddRotateXYZOp().Set(Gf.Vec3f(*angles))

    def save(self):
        assert self.stage.GetRootLayer().Export(str(self.path))
        self.path.write_text(self.path.read_text().rstrip() + '\n')
        stage = Usd.Stage.Open(str(self.path))
        assert not stage.GetCompositionErrors()
        return stage


def look_at(eye, aim, up=(0, 1, 0)):
    return Gf.Matrix4d().SetLookAt(Gf.Vec3d(*eye), Gf.Vec3d(*aim), Gf.Vec3d(*up)).GetInverse()


def phase(frame):
    return math.tau * (frame - 1) / 96


def dolly_zoom():
    scene = Set('semaphore-alley.usda')
    scene.timeline()
    pavement = scene.material('Pavement', (.055, .11, .15))
    steel = scene.material('Oxide', (.12, .34, .35), .29, .25)
    navy = scene.material('Slate', (.026, .07, .105))
    ivory = scene.material('Ceramic', (.81, .70, .46), .29)
    copper = scene.material('SignalRed', (.78, .12, .045), .31)
    lamp = scene.material('SignalGlass', (.98, .47, .035), .21, glow=(.34, .10, .01))
    scene.block('Pavement', (0, -.17, -6), (33, .3, 40), pavement)
    scene.block('FarWall', (0, 4, -22), (35, 9, .5), navy)
    for i in range(6):
        z = -2.8 - 3.35 * i
        for side, x in (('L', -3.4), ('R', 3.4)):
            scene.block(f'{side}Pier{i}', (x, 2.4, z), (.5, 4.8, .56), steel)
            scene.block(f'{side}Foot{i}', (x, .26, z), (.92, .52, .86), navy)
            scene.block(f'{side}Lamp{i}', (x * .91, 3.7, z), (.17, .62, .18), lamp)
        scene.block(f'Lintel{i}', (0, 4.76, z), (7.25, .34, .46), steel)
        scene.block(f'Crosswalk{i}', (0, -.009, z), (5.7, .022, .11), ivory)
        scene.block(f'AisleMarker{i}', (0, -.008, z+1.3), (.13, .024, .62), copper)
    scene.cylinder('Base', (0, .09, 0), .7, .18, navy)
    scene.cylinder('Pole', (0, .68, 0), .095, 1.2, ivory)
    scene.cylinder('Housing', (0, 1.53, 0), .69, .29, navy, 'Z')
    scene.cylinder('Bezel', (0, 1.53, .17), .62, .08, copper, 'Z')
    scene.cylinder('Dial', (0, 1.53, .218), .51, .045, ivory, 'Z')
    scene.block('Needle', (.02, 1.59, .257), (.084, .66, .027), copper, (0, 0, -37))
    scene.cylinder('NeedlePivot', (0, 1.53, .29), .112, .07, steel, 'Z')
    for i in range(12):
        angle = math.tau * i / 12
        scene.block(f'DialMark{i}', (.438 * math.sin(angle), 1.53 + .438 * math.cos(angle), .254),
                    (.025, .079, .012), navy, (0, 0, -i * 30))

    aim = (0, 1.53, .25)
    cam, move = scene.camera('DollyZoom', (0, 1.53, 8.25), aim, 46)
    _, comparison_move = scene.camera('DollyOnly', (0, 1.53, 8.25), aim, 46)
    for frame in FRAMES:
        distance = 5.8 + 2.2 * math.cos(phase(frame))
        matrix = look_at((0, aim[1], aim[2] + distance), aim)
        move.Set(matrix, frame)
        comparison_move.Set(matrix, frame)
        cam.GetFocalLengthAttr().Set(distance * 5.75, frame)
    scene.distant('Key', (-41, -31, 0), 2.55, (1, .87, .70))
    scene.distant('Rim', (-17, 138, 0), 1.85, (.38, .73, 1))

    stage = scene.save()
    zoom = UsdGeom.Camera.Get(stage, cam.GetPath())
    comparison = UsdGeom.Camera.Get(stage, f'{WORLD}/Cameras/DollyOnly')
    for frame in FRAMES:
        camera = zoom.GetCamera(frame)
        distance = camera.transform.ExtractTranslation()[2] - aim[2]
        assert math.isclose(camera.focalLength / distance, 5.75, rel_tol=1e-6)
        assert comparison.GetCamera(frame).transform == camera.transform
        assert comparison.GetCamera(frame).focalLength == 46


def survey():
    scene = Set('tide-gauge.usda')
    sea = scene.material('Glaze', (.047, .35, .35), .27)
    cream = scene.material('Porcelain', (.77, .81, .64), .32)
    saffron = scene.material('Saffron', (.9, .4, .07), .3)
    base = scene.material('Driftwood', (.22, .095, .047))
    table = scene.material('Tabletop', (.1, .19, .215))
    rubber = scene.material('Graphite', (.035, .047, .061))
    scene.block('Table', (0, -.18, 0), (100, .3, 100), table)
    scene.cylinder('Plinth', (0, .09, 0), 2.3, .18, base)
    scene.cylinder('Foot', (0, .24, 0), 1.28, .19, rubber)
    scene.cylinder('Body', (0, .96, 0), 1.08, 1.35, sea)
    scene.cylinder('Waist', (0, .56, 0), 1.13, .09, saffron)
    scene.cylinder('Crown', (0, 1.66, 0), 1.24, .24, cream)
    scene.cylinder('GlassRim', (0, 1.805, 0), 1.125, .12, saffron)
    scene.cylinder('Chart', (0, 1.88, 0), 1.005, .045, cream)
    for i in range(16):
        angle = math.tau * i / 16
        scene.block(f'Bearing{i}', (.88 * math.sin(angle), 1.909, .88 * math.cos(angle)),
                    (.035 if i % 4 else .08, .017, .13), rubber, (0, i * 22.5, 0))
    scene.block('Pointer', (0, 1.944, .13), (.087, .046, 1.35), saffron, (0, -32, 0))
    scene.cylinder('PointerHub', (0, 1.96, 0), .16, .10, sea)
    for i in range(7):
        scene.block(f'Vent{i}', ((i-3)*.19, 1.08, 1.08 - (i-3)**2*.017), (.092, .38, .07), rubber)
    for side, x in (('Left', -1.28), ('Right', 1.28)):
        scene.block(side + 'Mount', (x, .35, 0), (.64, .24, .48), rubber)
        scene.cylinder(side + 'Fastener', (x*1.13, .5, 0), .12, .1, cream)
    scene.camera('Perspective', (4.5, 4.4, 6.7), (0, .73, 0), 43)
    for name, eye, aim, up in [('Plan', (0, 8, 0), (0, 0, 0), (0, 0, -1)),
                               ('Elevation', (0, .93, 8), (0, .93, 0), (0, 1, 0))]:
        scene.camera(name, eye, aim, None, gate=(61.5, 41), up=up, orthographic=True)
    scene.distant('Key', (-43, -25, 0), 2.8, (1, .93, .78))
    scene.distant('Rim', (-28, 148, 0), 1.8, (.62, .78, 1))

    stage = scene.save()
    for name in ('Plan', 'Elevation'):
        cam = UsdGeom.Camera.Get(stage, f'{WORLD}/Cameras/{name}').GetCamera()
        assert cam.projection == Gf.Camera.Orthographic
        assert math.isclose(cam.frustum.window.GetSize()[0], 6.15)


def light_sweep():
    scene = Set('light-sweep.usda')
    scene.timeline()
    dark = scene.material('BlueBlack', (.031, .043, .076))
    violet = scene.material('Violet', (.19, .102, .25))
    sand = scene.material('Bisque', (.67, .57, .43), .42)
    pewter = scene.material('Pewter', (.33, .37, .43), .26, .47)
    olive = scene.material('Celadon', (.25, .36, .29), .25)
    scene.block('Stage', (0, -.18, 0), (30, .31, 25), dark)
    scene.block('Cyclorama', (0, 3, -3.3), (30, 6.4, .25), violet)
    for i in range(17):
        scene.block(f'WallFlute{i}', ((i-8)*.71, 3, -3.12), (.26, 6, .13), dark)
    for x, label, material, width, height, lip in [
        (-2.22, 'Bisque', sand, .82, 1.13, .26),
        (0, 'Pewter', pewter, 1, .93, .34),
        (2.22, 'Celadon', olive, .87, 1.03, .25),
    ]:
        scene.cylinder(label+'Plinth', (x, .26, 0), .84, .56, dark)
        scene.cylinder(label+'Ring', (x, .55, 0), .87, .07, pewter)
        scene.cylinder(label+'Foot', (x, .69, 0), .43, .21, material)
        scene.sphere(label+'Vessel', (x, 1.22, 0), .64, material, (width, height, width))
        top = 1.40 + .55 * height
        scene.cylinder(label+'Neck', (x, top - .17, 0), lip * .87, .28, material)
        scene.cylinder(label+'Lip', (x, top - .035, 0), lip, .07, material)
        scene.cylinder(label+'Mouth', (x, top, 0), lip * .75, .014, dark)
    scene.camera('LockedOff', (3.15, 3.2, 11.2), (0, 1.13, -.4), 50)
    scene.distant('Fill', (-22, 29, 0), 1.06, (.51, .63, 1))
    scene.distant('Rim', (-20, 165, 0), .72, (.65, .74, 1))

    lamp = UsdLux.SphereLight.Define(scene.stage, f'{WORLD}/Lights/Sweep')
    lamp.CreateRadiusAttr(.18)
    lamp.CreateNormalizeAttr(True)
    shaping = UsdLux.ShapingAPI.Apply(lamp.GetPrim())
    shaping.CreateShapingConeAngleAttr(22)
    shaping.CreateShapingConeSoftnessAttr(.55)
    intensity = lamp.CreateIntensityAttr()
    color = lamp.CreateColorAttr()
    move = lamp.AddTransformOp()
    for frame in FRAMES:
        t = (.5 - .5 * math.cos(phase(frame)))
        eye = (-2.35 + 4.7*t, 3.65, 3.2)
        matrix = look_at(eye, (eye[0], .78, -.9))
        rgb = Gf.Vec3f(1 - .66*t, .48 + .23*t, .21 + .79*t)
        energy = 86 + 36 * math.sin(math.pi*t)
        if frame == 1:
            move.Set(matrix)
            color.Set(rgb)
            intensity.Set(energy)
        move.Set(matrix, frame)
        color.Set(rgb, frame)
        intensity.Set(energy, frame)

    stage = scene.save()
    lamp = UsdLux.SphereLight.Get(stage, lamp.GetPath())
    assert lamp.GetColorAttr().Get(1)[0] > lamp.GetColorAttr().Get(1)[2]
    assert lamp.GetColorAttr().Get(49)[2] > lamp.GetColorAttr().Get(49)[0]
    assert lamp.GetIntensityAttr().Get(25) > lamp.GetIntensityAttr().Get(1)
    assert lamp.ComputeLocalToWorldTransform(49).ExtractTranslation()[0] > 2
    assert lamp.ComputeLocalToWorldTransform(97) == lamp.ComputeLocalToWorldTransform(1)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    dolly_zoom()
    survey()
    light_sweep()
