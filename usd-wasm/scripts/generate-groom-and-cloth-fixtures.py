"""Author the original groom and package Blender's baked cloth as USD value clips."""
import argparse
import json
from math import cos, sin, sqrt, pi, tau
from pathlib import Path
from random import Random

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

DEST = Path(__file__).resolve().parents[1] / 'tests/fixtures/coverage/groom-and-cloth'
CREAM = (.83, .67, .46)
INK = (.045, .032, .055)
BRASS = (.82, .42, .11)


def scene(name, doc, eye, target, focal_length):
    stage = Usd.Stage.CreateNew(str(DEST / (name + '.usda')))
    stage.GetRootLayer().documentation = doc
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(stage, 1)
    stage.SetStartTimeCode(1)
    stage.SetEndTimeCode(48)
    stage.SetTimeCodesPerSecond(24)
    stage.SetFramesPerSecond(24)
    world = UsdGeom.Xform.Define(stage, '/World')
    stage.SetDefaultPrim(world.GetPrim())
    cam = UsdGeom.Camera.Define(stage, '/World/Camera')
    cam.CreateFocalLengthAttr(focal_length)
    cam.CreateHorizontalApertureAttr(36)
    cam.CreateVerticalApertureAttr(27)
    cam.AddTransformOp().Set(Gf.Matrix4d().SetLookAt(Gf.Vec3d(*eye), Gf.Vec3d(*target), Gf.Vec3d(0, 1, 0)).GetInverse())
    for name, intensity, aim, color in [
        ('Key', 2.8, (-34, -29, 0), (1, .91, .78)),
        ('Rim', 1.65, (-37, 148, 0), (.65, .82, 1)),
    ]:
        light = UsdLux.DistantLight.Define(stage, '/World/' + name)
        light.CreateIntensityAttr(intensity)
        light.CreateColorAttr(color)
        light.CreateAngleAttr(.6)
        light.AddRotateXYZOp().Set(aim)
    UsdLux.DomeLight.Define(stage, '/World/Fill').CreateIntensityAttr(.26)
    return stage


def place(prim, at, rgb, scale=None, rotation=None):
    prim.CreateDisplayColorAttr([rgb])
    prim.AddTranslateOp().Set(at)
    if rotation is not None:
        prim.AddRotateXYZOp().Set(rotation)
    if scale is not None:
        prim.AddScaleOp().Set(scale)
    return prim


def orb(stage, name, at, scale, rgb):
    return place(UsdGeom.Sphere.Define(stage, '/World/' + name), at, rgb, scale)


def block(stage, name, at, scale, rgb):
    shape = UsdGeom.Cube.Define(stage, '/World/' + name)
    shape.CreateSizeAttr(1)
    return place(shape, at, rgb, scale)


def extents(points):
    return [tuple(op(p[axis] for p in points) for axis in range(3)) for op in (min, max)]


def write_clips(schema, base_name, split, author_sample):
    directory = DEST / 'clips'
    directory.mkdir(exist_ok=True)
    file_paths = [directory / f'{base_name}-{n}.usdc' for n in (1, 2)]
    clips = []
    for path, frames in zip(file_paths, split):
        clip = Usd.Stage.CreateNew(str(path))
        prim = type(schema).Define(clip, schema.GetPath())
        for frame in frames:
            author_sample(prim, frame)
        clip.GetRootLayer().Save()
        clips.append(clip)
    # Keep a default pose in a weaker layer. A default in the clip's anchor
    # layer would mask all the clip samples on that same attribute.
    rest_path = directory / f'{base_name}-rest.usdc'
    rest = Usd.Stage.CreateNew(str(rest_path))
    rest_prim = rest.OverridePrim(schema.GetPath())
    for attr in clips[0].GetPrimAtPath(schema.GetPath()).GetAuthoredAttributes():
        if attr.GetNumTimeSamples():
            animated = schema.GetPrim().GetAttribute(attr.GetName())
            animated.Clear()
            rest_prim.CreateAttribute(attr.GetName(), attr.GetTypeName(), custom=False).Set(attr.Get(1))
    rest.GetRootLayer().Save()
    schema.GetPrim().GetStage().GetRootLayer().subLayerPaths.append('clips/' + rest_path.name)

    manifest_path = directory / f'{base_name}-manifest.usda'
    manifest = Usd.ClipsAPI.GenerateClipManifestFromLayers([clip.GetRootLayer() for clip in clips], schema.GetPath())
    manifest.Export(str(manifest_path))
    api = Usd.ClipsAPI(schema.GetPrim())
    api.SetClipAssetPaths([Sdf.AssetPath('clips/' + path.name) for path in file_paths])
    api.SetClipManifestAssetPath(Sdf.AssetPath('clips/' + manifest_path.name))
    api.SetClipPrimPath(schema.GetPath().pathString)
    api.SetClipActive([(1, 0), (25, 1)])
    api.SetClipTimes([(1, 1), (48, 48)])


def make_groom():
    stage = scene('fox-groom', 'A tapered curve groom with stable roots, animated tips and two value-clip files.',
                  (2.65, 2.32, 6.2), (0, 1.22, 0), 47)
    block(stage, 'Plinth', (0, -.09, 0), (3.15, .18, 2.12), (.30, .20, .39))
    block(stage, 'Inlay', (0, .018, .89), (2.81, .036, .10), BRASS)
    orb(stage, 'Neck', (0, .44, -.09), (.68, .47, .55), CREAM)
    center, head = Gf.Vec3d(0, 1.12, 0), Gf.Vec3d(.84, .64, .62)
    orb(stage, 'Head', center, head, (.46, .14, .062))
    for sign, side in [(-1, 'Left'), (1, 'Right')]:
        ear = UsdGeom.Cone.Define(stage, '/World/' + side + 'Ear')
        ear.CreateAxisAttr('Y')
        ear.CreateHeightAttr(.78)
        ear.CreateRadiusAttr(.30)
        place(ear, (sign*.47, 1.87, -.05), (.53, .16, .08), (1, 1, .51), (0, 0, -sign*13))
        inner = UsdGeom.Cone.Define(stage, '/World/' + side + 'InnerEar')
        inner.CreateAxisAttr('Y')
        inner.CreateHeightAttr(.55)
        inner.CreateRadiusAttr(.21)
        place(inner, (sign*.475, 1.875, .075), (.85, .43, .29), (1, 1, .25), (0, 0, -sign*13))
        orb(stage, side + 'Cheek', (sign*.26, .94, .46), (.41, .26, .255), CREAM)
        orb(stage, side + 'Eye', (sign*.31, 1.28, .555), (.098, .103, .076), INK)
        orb(stage, side + 'Glint', (sign*.31-.026, 1.309, .625), (.022, .025, .014), (1, .93, .76))
    orb(stage, 'Nose', (0, 1.06, .743), (.129, .086, .11), INK)
    orb(stage, 'Mouth', (0, .905, .685), (.102, .028, .036), (.34, .12, .09))

    curves = UsdGeom.BasisCurves.Define(stage, '/World/Coat')
    curves.CreateTypeAttr('linear')
    curves.CreateWrapAttr('nonperiodic')
    rng = Random(23)
    keys, widths, colors, uv = [], [], [], []
    strands, segments = 1850, 8
    golden = pi * (3 - sqrt(5))
    for i in range(strands):
        y = 1 - 2 * (i + .5) / strands
        longitude = i * golden
        radius = sqrt(1-y*y)
        x, z = radius * cos(longitude), radius * sin(longitude)
        if z > .54 and abs(x) < .68 and y < .57:
            continue
        normal = Gf.Vec3d(x / head[0], y / head[1], z / head[2]).GetNormalized()
        root = center + Gf.Vec3d(x * head[0], y * head[1], z * head[2])
        sweep = Gf.Vec3d(.49 * x, .18 + .18*y, -.19)
        length = rng.uniform(.125, .225) * (1 + .3*abs(x))
        tint = rng.uniform(.73, 1.25)
        auburn = (.47 + .16 * y, .125 + .047*y, .044)
        color = (.8,.55,.31) if z > .2 and y < -.22 else auburn
        colors.append(tuple(c * tint for c in color))
        uv.append(((longitude / tau) % 1, (y + 1) / 2))
        keys.append((root, normal, sweep, length, i))
        widths.extend(.0166 * (1 - (j / (segments-1))**1.25) + .0013 for j in range(segments))
    curves.CreateCurveVertexCountsAttr([segments] * len(keys))
    curves.CreateWidthsAttr(widths)
    curves.SetWidthsInterpolation('vertex')
    curves.CreateDisplayColorPrimvar('uniform').Set(colors)
    UsdGeom.PrimvarsAPI(curves).CreatePrimvar('st', Sdf.ValueTypeNames.TexCoord2fArray, 'uniform').Set(uv)

    def coat_sample(prim, frame):
        points = []
        phase = (frame - 1) * tau / 47
        for anchor, normal, sweep, length, index in keys:
            gust = (.34 + .66 * sin(phase)**2) * sin(phase + index * .0014)
            for segment in range(segments):
                t = segment / (segments - 1)
                bend = Gf.Vec3d(.092 * gust, .038 * abs(gust), -.025 * gust)
                points.append(anchor + normal * (length*(t-.24*t*t)) + sweep * (length*t*t) + bend * (t*t))
        prim.CreatePointsAttr().Set(points, frame)
        prim.CreateExtentAttr().Set(extents(points), frame)

    write_clips(curves, 'coat', [[1,5,9,13,17,21,24], [25,29,33,37,41,45,48]], coat_sample)
    stage.GetRootLayer().Save()


def cloth_look(stage):
    material = UsdShade.Material.Define(stage, '/World/BannerMaterial')
    reader = UsdShade.Shader.Define(stage, '/World/BannerMaterial/ReadColor')
    reader.CreateIdAttr('UsdPrimvarReader_float3')
    reader.CreateInput('varname', Sdf.ValueTypeNames.String).Set('displayColor')
    surface = UsdShade.Shader.Define(stage, '/World/BannerMaterial/Surface')
    surface.CreateIdAttr('UsdPreviewSurface')
    surface.CreateInput('roughness', Sdf.ValueTypeNames.Float).Set(.82)
    surface.CreateInput('diffuseColor', Sdf.ValueTypeNames.Color3f).ConnectToSource(
        reader.CreateOutput('result', Sdf.ValueTypeNames.Float3))
    material.CreateSurfaceOutput().ConnectToSource(surface.CreateOutput('surface', Sdf.ValueTypeNames.Token))
    return material


def make_banner(bake, split_seam):
    label = 'released-banner' if split_seam else 'wind-banner'
    doc = ('The stitched center separates at frame 25. USD swaps point and index arrays at the clip boundary.'
           if split_seam else 'A Blender cloth simulation baked to two USD clips. The rail pins stay fixed.')
    stage = scene(label, doc, (2.5, 2.75, 7), (0, 1.41, -.15), 46)
    color = (.24, .24, .38) if split_seam else (.145, .27, .26)
    block(stage, 'Deck', (0,-.09,0), (3.9,.18,2.4), color)
    block(stage, 'TopRail', (0,2.82,-.05), (3.43,.11,.14), BRASS)
    for sign, side in [(-1,'Left'), (1,'Right')]:
        block(stage, side + 'Upright', (sign*1.65,1.42,-.22), (.115,2.84,.13), INK)
        block(stage, side + 'Foot', (sign*1.65,.07,-.15), (.48,.14,.67), BRASS)
        block(stage, side + 'RailCollar', (sign*1.65,2.78,-.13), (.21,.17,.23), BRASS)
    for i in range(9):
        x = (-1.32 + 2.64*i/8) * .93
        block(stage, 'Clamp' + str(i+1), (x,2.784,-.024), (.073,.12,.099), (.22, .09, .055))

    cols, rows = bake['columns'], bake['rows']
    seam = cols // 2
    faces = bake['faces']
    mesh = UsdGeom.Mesh.Define(stage, '/World/Banner')
    mesh.CreateFaceVertexCountsAttr([4] * len(faces))
    mesh.CreateSubdivisionSchemeAttr('none')
    mesh.CreateDoubleSidedAttr(True)
    palette = [(.052,.37,.31),(.092,.51,.43),(.84,.5,.18),(.86,.74,.5)]
    if split_seam:
        palette[:2] = [(.36,.14,.32),(.62,.27,.39)]
    colors, texcoord = [], []
    for v in range(rows-1):
        for u in range(cols-1):
            band = min(u, cols-2-u)
            diamond = abs(u-(cols-2)/2) + abs((v-(rows-2)/2)*1.25)
            choice = 2 if band in (1, 3) or 5 < diamond < 7 or v in (1, rows-3) else 3 if diamond < 2 else ((u//3 + v//4) % 2)
            colors.append(palette[choice])
    for face in faces:
        texcoord.extend(((i % cols)/(cols-1), 1-(i//cols)/(rows-1)) for i in face)
    mesh.CreateDisplayColorPrimvar('uniform').Set(colors)
    UsdGeom.PrimvarsAPI(mesh).CreatePrimvar('st', Sdf.ValueTypeNames.TexCoord2fArray, 'faceVarying').Set(texcoord)
    UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(cloth_look(stage))
    mesh.CreateFaceVertexIndicesAttr([i for face in faces for i in face])
    mesh.CreatePointsAttr(bake['samples']['1'])
    mesh.CreateExtentAttr(extents(bake['samples']['1']))

    def cloth_sample(prim, frame):
        points = [list(p) for p in bake['samples'][str(frame)]]
        torn = split_seam and frame >= 25
        if split_seam:
            indices = [rows*cols + i//cols if torn and face[0] % cols >= seam and i % cols == seam else i
                       for face in faces for i in face]
            prim.CreateFaceVertexIndicesAttr().Set(indices, frame)
        if torn:
            for v in range(rows):
                i = v * cols + seam
                opening = (.10 + .54*(frame-25)/23) * (v/(rows-1))**1.35
                x, y, z = points[i]
                for column in range(cols):
                    point = points[v * cols + column]
                    point[0] += opening/2 if column > seam else -opening/2
                    if column > seam:
                        point[2] -= opening*.37
                points.append([x + opening/2, y, z - opening*.37])
        prim.CreatePointsAttr().Set(points, frame)
        prim.CreateExtentAttr().Set(extents(points), frame)

    write_clips(mesh, label, [range(1,25), range(25,49)], cloth_sample)
    stage.GetRootLayer().Save()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bake', type=Path, help='Mesh samples from bake-banner-cloth.py')
    args = parser.parse_args()
    make_groom()
    bake = json.loads(args.bake.read_text())
    for tear in [False, True]:
        make_banner(bake, tear)
