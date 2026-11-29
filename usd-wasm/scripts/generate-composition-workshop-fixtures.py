#!/usr/bin/env python3
"""Generate and validate the composition workshop with native OpenUSD Python."""
import json
import math
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade, UsdUtils

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'tests/fixtures'
OUT = FIXTURES / 'coverage/composition-workshop'
TYPE = Sdf.ValueTypeNames
INK = (.035, .065, .095)
TEAL = (.035, .44, .40)
CREAM = (.76, .68, .49)
GOLD = (.90, .50, .09)
CORAL = (.78, .18, .11)
ICE = (.45, .62, .72)
entries = []
validation = []


def stage(file, root='/World'):
    path = OUT / file
    path.parent.mkdir(parents=True, exist_ok=True)
    layer = Sdf.Layer.FindOrOpen(str(path)) or Sdf.Layer.CreateNew(str(path))
    layer.Clear()
    result = Usd.Stage.Open(layer)
    UsdGeom.SetStageUpAxis(result, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(result, 1)
    result.SetDefaultPrim(UsdGeom.Xform.Define(result, root).GetPrim())
    return result


def save(s):
    layer = s.GetRootLayer()
    layer.Save()
    path = Path(layer.realPath)
    path.write_text(path.read_text().rstrip() + '\n')


def pose(prim, at=(0, 0, 0), scale=(1, 1, 1)):
    prim.AddTranslateOp().Set(Gf.Vec3d(*at))
    if scale != (1, 1, 1):
        prim.AddScaleOp().Set(Gf.Vec3f(*scale))
    return prim


def surface(s, path, color, roughness=.38, metallic=.12):
    material = UsdShade.Material.Define(s, path)
    shader = UsdShade.Shader.Define(s, path + '/Surface')
    shader.CreateIdAttr('UsdPreviewSurface')
    shader.CreateInput('diffuseColor', TYPE.Color3f).Set(Gf.Vec3f(*color))
    shader.CreateInput('roughness', TYPE.Float).Set(roughness)
    shader.CreateInput('metallic', TYPE.Float).Set(metallic)
    material.CreateSurfaceOutput().ConnectToSource(shader.CreateOutput('surface', TYPE.Token))
    return material


def paint(primitive, color, material=None):
    primitive.CreateDisplayColorAttr([Gf.Vec3f(*color)])
    if material:
        UsdShade.MaterialBindingAPI.Apply(primitive.GetPrim()).Bind(material)
    return primitive


def block(s, path, at, scale, color, material=None):
    g = UsdGeom.Cube.Define(s, path)
    g.CreateSizeAttr(1)
    return paint(pose(g, at, scale), color, material)


def ball(s, path, at, radius, color, scale=(1, 1, 1)):
    g = UsdGeom.Sphere.Define(s, path)
    g.CreateRadiusAttr(radius)
    return paint(pose(g, at, scale), color)


def tube(s, path, at, radius, height, color, axis='Y'):
    g = UsdGeom.Cylinder.Define(s, path)
    g.CreateRadiusAttr(radius)
    g.CreateHeightAttr(height)
    g.CreateAxisAttr(axis)
    return paint(pose(g, at), color)


def view(s, eye, aim, path='/World/Camera', focal=44):
    cam = UsdGeom.Camera.Define(s, path)
    cam.CreateFocalLengthAttr(focal)
    cam.CreateHorizontalApertureAttr(36)
    cam.CreateVerticalApertureAttr(27)
    cam.AddTransformOp().Set(Gf.Matrix4d().SetLookAt(
        Gf.Vec3d(*eye), Gf.Vec3d(*aim), Gf.Vec3d(0, 1, 0)).GetInverse())


def light(s, name, angle, intensity, color):
    lamp = UsdLux.DistantLight.Define(s, '/World/Lights/' + name)
    lamp.CreateNormalizeAttr(True)
    lamp.CreateIntensityAttr(intensity)
    lamp.CreateColorAttr(Gf.Vec3f(*color))
    lamp.AddRotateXYZOp().Set(Gf.Vec3f(*angle))


def studio(s, eye, aim, focal=44):
    view(s, eye, aim, focal=focal)
    light(s, 'Key', (-39, -23, 0), 2.6, (1, .91, .79))
    light(s, 'Fill', (-22, 136, 0), 1.45, (.53, .73, 1))


def finish(s, slug, label, group, features, instruction, checks, **options):
    save(s)
    path = Path(s.GetRootLayer().realPath)
    composed = Usd.Stage.Open(str(path))
    errors = composed.GetCompositionErrors()
    assert not errors, errors
    layers, assets, unresolved = UsdUtils.ComputeAllDependencies(str(path))
    assert not unresolved, unresolved
    files = [path.relative_to(FIXTURES).as_posix()]
    files += sorted({Path(dep.realPath).relative_to(FIXTURES).as_posix() for dep in layers if dep.realPath} -
                    set(files))
    files += sorted(Path(dep).relative_to(FIXTURES).as_posix() for dep in assets)
    for explanation, test in checks.items():
        assert test(composed), f'{slug}: {explanation}'
    entry = dict(id='workshop-' + slug, label=label, group=group, root=files[0], files=files,
                 features=features, expected={'needle': instruction}, assertions=list(checks),
                 scenePrimitiveLightIntensityScale=1, environment='none', thumbnailCameraLight=False)
    entries.append(dict(entry, **options))
    validation.append(dict(id=entry['id'], root=files[0], opens=True, compositionErrors=[],
                           assertions=[{'assertion': check, 'passed': True} for check in checks]))


def retrofit():
    # Internal references identify parts by absolute prim paths. Authoring all
    # three list operations over the same prim is distinct from hiding a child.
    catalog = stage('retrofit/catalog.usda')
    library = catalog.CreateClassPrim('/Modules')
    for name in ('Fuses', 'Meter', 'Relay', 'Guard'):
        UsdGeom.Xform.Define(catalog, str(library.GetPath()) + '/' + name)
    for i in range(3):
        tube(catalog, f'/Modules/Fuses/Fuse{i}', (-.49 + .17*i, .23, .24), .057, .43, CORAL)
    tube(catalog, '/Modules/Meter/Dial', (.20, .34, .25), .25, .13, CREAM, 'Z')
    tube(catalog, '/Modules/Meter/NeedleHub', (.20, .34, .33), .055, .025, GOLD, 'Z')
    block(catalog, '/Modules/Relay/Coil', (-.33, .35, .24), (.46, .37, .28), TEAL)
    block(catalog, '/Modules/Relay/CoilInset', (-.33, .35, .385), (.31, .19, .018), GOLD)
    for i,x in enumerate((-.58, .58)):
        block(catalog, f'/Modules/Guard/Rail{i}', (x, .4, .39), (.04, .67, .055), ICE)
    save(catalog)

    issue = stage('retrofit/issue.usda')
    issue.GetRootLayer().subLayerPaths = ['catalog.usda']
    for name, x, color in [('Original', -1.0, INK), ('Retrofit', 1.0, TEAL)]:
        kit = pose(UsdGeom.Xform.Define(issue, '/World/' + name), (x, 0, 0))
        kit.GetPrim().GetReferences().AddInternalReference('/Modules/Fuses')
        kit.GetPrim().GetReferences().AddInternalReference('/Modules/Meter')
        inspection = Usd.CollectionAPI.Apply(kit.GetPrim(), 'inspection')
        inspection.CreateIncludesRel().SetTargets([f'/World/{name}/Fuse0', f'/World/{name}/Dial'])
        block(issue, f'/World/{name}/Case', (0, .37, -.03), (1.35, .83, .43), color)
        block(issue, f'/World/{name}/Tray', (0, -.095, 0), (1.55, .16, .95), ICE)
    save(issue)

    edit = stage('retrofit/retrofit.usda')
    edit.GetRootLayer().subLayerPaths = ['issue.usda']
    updated = edit.OverridePrim('/World/Retrofit')
    refs = updated.GetReferences()
    refs.RemoveReference(Sdf.Reference('', '/Modules/Fuses'))
    refs.AddInternalReference('/Modules/Relay')
    refs.AddInternalReference('/Modules/Guard', position=Usd.ListPositionBackOfAppendList)
    includes = Usd.CollectionAPI(updated, 'inspection').GetIncludesRel()
    includes.RemoveTarget('/World/Retrofit/Fuse0')
    includes.AddTarget('/World/Retrofit/Coil')
    studio(edit, (3, 2.25, 6.6), (0, .34, 0), 59)
    finish(edit, 'switchyard-retrofit', 'Switchyard Retrofit', 'Composition',
           ['reference list editing', 'relationship list editing', 'collections', 'delete', 'prepend', 'append'],
           'Compare the two kits. In Files, inspect the reference list and the inspection collection targets in issue.usda and retrofit.usda.',
           {'The original keeps its fuses and meter': lambda s: all(s.GetPrimAtPath('/World/Original/'+n) for n in ['Fuse0','Dial']),
            'The retrofit keeps its meter, gains a relay and guard, and loses its fuses': lambda s:
                all(s.GetPrimAtPath('/World/Retrofit/'+n) for n in ['Dial','Coil','Rail0']) and not s.GetPrimAtPath('/World/Retrofit/Fuse0'),
            'The collection replaces its Fuse0 target and keeps Dial': lambda s:
                {str(p) for p in s.GetRelationshipAtPath('/World/Retrofit.collection:inspection:includes').GetTargets()} ==
                {'/World/Retrofit/Coil', '/World/Retrofit/Dial'}})


def finish_menu():
    base = stage('finish-menu/base.usda')
    pot = UsdGeom.Xform.Define(base, '/World/Vessel').GetPrim()
    body = tube(base, '/World/Vessel/Body', (0, .63, 0), .6, 1.08, TEAL)
    body.GetDisplayColorAttr().Clear()
    for name,y,r in [('Foot', .14,.49), ('Rim',1.18,.65), ('Shoulder',1.04,.63)]:
        tube(base, '/World/Vessel/'+name, (0,y,0), r, .13, GOLD)
    tube(base, '/World/Vessel/Mouth', (0,1.246,0), .49, .008, INK)
    glaze = pot.GetVariantSets().AddVariantSet('glaze')
    for name, color in [('Petrol', TEAL), ('Clay', CORAL)]:
        glaze.AddVariant(name); glaze.SetVariantSelection(name)
        with glaze.GetVariantEditContext(): paint(body, color)
    glaze.SetVariantSelection('Petrol')
    decal = pot.GetVariantSets().AddVariantSet('decal')
    decal.AddVariant('Workshop'); decal.SetVariantSelection('Workshop')
    with decal.GetVariantEditContext():
        block(base, '/World/Vessel/Badge', (0,.66,.61), (.24,.14,.035), CREAM)
    save(base)
    s = stage('finish-menu/edition.usda')
    s.GetRootLayer().subLayerPaths = ['base.usda']
    pot = s.GetPrimAtPath('/World/Vessel')
    spec = Sdf.CreatePrimInLayer(s.GetRootLayer(), pot.GetPath())
    op = Sdf.StringListOp()
    op.deletedItems = ['decal']
    op.prependedItems = ['mount']
    spec.SetInfo('variantSetNames', op)
    glaze = pot.GetVariantSets().GetVariantSet('glaze')
    glaze.AddVariant('Honey'); glaze.SetVariantSelection('Honey')
    with glaze.GetVariantEditContext(): paint(UsdGeom.Cylinder.Get(s, '/World/Vessel/Body'), GOLD)
    mount = pot.GetVariantSets().GetVariantSet('mount')
    for name in ['Stone', 'Bare']:
        mount.AddVariant(name); mount.SetVariantSelection(name)
        with mount.GetVariantEditContext():
            if name == 'Stone':
                tube(s, '/World/Vessel/Stand', (0,.035,0), .86, .12, INK)
    mount.SetVariantSelection('Stone')
    studio(s, (2, 2.25, 4), (0,.65,0), 56)
    finish(s, 'ceramic-finish-menu', 'Ceramic Finish Menu', 'Composition',
           ['variant-set list editing', 'sparse opinions', 'variant selection'],
           'Select Vessel and try glaze and mount. The weaker source defines decal; the edition removes that set and adds the Honey option to glaze.',
           {'The composed set list includes mount and omits decal': lambda s:
                set(s.GetPrimAtPath('/World/Vessel').GetVariantSets().GetNames()) == {'mount','glaze'},
            'The edition adds Honey and retains both earlier glazes': lambda s:
                set(s.GetPrimAtPath('/World/Vessel').GetVariantSets().GetVariantSet('glaze').GetVariantNames()) == {'Honey','Petrol','Clay'},
            'Removing the decal set also removes its composed badge': lambda s: not s.GetPrimAtPath('/World/Vessel/Badge')})


def radio():
    s = stage('field-radio.usda')
    radio = UsdGeom.Xform.Define(s, '/World/Radio').GetPrim()
    block(s, '/World/Radio/Shell', (0,.65,0), (1.95,1.18,.72), INK)
    block(s, '/World/Radio/Face', (0,.65,.365), (1.80,1.04,.055), TEAL)
    block(s, '/World/Radio/Screen', (-.40,.76,.405), (.75,.37,.035), CREAM)
    for i,w in enumerate([.22,.36,.48]):
        block(s, f'/World/Radio/ScreenTick{i}', (-.43,.72+i*.09,.428), (w,.032,.013), INK)
    tube(s, '/World/Radio/Tuner', (.54,.53,.44), .17,.12,GOLD,'Z')
    block(s, '/World/Radio/Plinth', (0,.035,0), (2.33,.12,1.1), ICE)
    config = radio.GetVariantSets().AddVariantSet('configuration')
    for name in ['Portable','BaseStation']:
        config.AddVariant(name); config.SetVariantSelection(name)
        with config.GetVariantEditContext():
            if name == 'Portable':
                block(s, '/World/Radio/Handle', (0,1.34,0), (1.02,.14,.27), GOLD)
                support = UsdGeom.Xform.Define(s, '/World/Radio/Antenna')
                band = support.GetPrim().GetVariantSets().AddVariantSet('band')
                for option, h, color in [('Shortwave', .85, CORAL), ('UHF', .44, GOLD)]:
                    band.AddVariant(option); band.SetVariantSelection(option)
                    with band.GetVariantEditContext():
                        tube(s, '/World/Radio/Antenna/Mast', (.79,1.24+h/2,0), .037,h,color)
                        ball(s, '/World/Radio/Antenna/Cap', (.79,1.24+h,0), .084,color)
                band.SetVariantSelection('Shortwave')
            else:
                block(s, '/World/Radio/Dock', (0,.16,0), (2.13,.18,.84), CORAL)
                speaker = UsdGeom.Xform.Define(s, '/World/Radio/Speaker')
                grille = speaker.GetPrim().GetVariantSets().AddVariantSet('grille')
                for option,count in [('Slats',5),('TwinDrivers',2)]:
                    grille.AddVariant(option);grille.SetVariantSelection(option)
                    with grille.GetVariantEditContext():
                        for i in range(count):
                            at = (-.34+i*.16, .38, .414) if count == 5 else (-.58+i*.36,.4,.44)
                            if count == 5:
                                block(s, f'/World/Radio/Speaker/Slat{i}', at, (.08,.23,.03), INK)
                            else:
                                tube(s, f'/World/Radio/Speaker/Driver{i}', at,.14,.07,INK,'Z')
                grille.SetVariantSelection('Slats')
    config.SetVariantSelection('Portable')
    studio(s, (2.5,2.55,5.6), (0,1.02,0), 55)

    def branches(st):
        root = st.GetPrimAtPath('/World/Radio')
        choice = root.GetVariantSets().GetVariantSet('configuration')
        st.SetEditTarget(st.GetSessionLayer())
        def options(path, variant):
            return st.GetPrimAtPath(path).GetVariantSets().GetVariantSet(variant).GetVariantNames()
        assert options('/World/Radio/Antenna','band') == ['Shortwave','UHF']
        choice.SetVariantSelection('BaseStation')
        return not st.GetPrimAtPath('/World/Radio/Antenna') and options('/World/Radio/Speaker','grille') == ['Slats','TwinDrivers']

    finish(s, 'field-radio', 'Field Radio', 'Composition',
           ['nested variants', 'branch-local children', 'dependent variant sets'],
           'On Radio, change configuration. Portable exposes Antenna → band; BaseStation exposes Speaker → grille.',
           {'Changing the outer option replaces the child and its editable variant set': branches})


def enamel():
    s = stage('enamel-console.usda')
    housing = surface(s, '/World/Console/Looks/Enamel', CORAL)
    enamel_input = housing.CreateInput('enamelColor', TYPE.Color3f)
    enamel_input.Set(Gf.Vec3f(*CORAL))
    enamel_input.GetAttr().SetDocumentation('Edit this input to recolor the housing without editing the shader.')
    roughness = housing.CreateInput('finishRoughness', TYPE.Float)
    roughness.Set(.24)
    outer = UsdShade.NodeGraph.Define(s, str(housing.GetPath()) + '/Finish')
    inner = UsdShade.NodeGraph.Define(s, str(outer.GetPath()) + '/Coating')
    shader = UsdShade.Shader.Define(s, str(inner.GetPath()) + '/Preview')
    shader.CreateIdAttr('UsdPreviewSurface')
    for label, key, source in [('color', 'diffuseColor', enamel_input), ('roughness', 'roughness', roughness)]:
        upstream = source
        for node in (outer, inner):
            port = node.CreateInput(label, source.GetTypeName())
            assert port.ConnectToSource(upstream)
            upstream = port
        assert shader.CreateInput(key, source.GetTypeName()).ConnectToSource(upstream)
    assert inner.CreateOutput('result', TYPE.Token).ConnectToSource(shader.CreateOutput('surface', TYPE.Token))
    assert outer.CreateOutput('result', TYPE.Token).ConnectToSource(inner.GetOutput('result'))
    assert housing.GetSurfaceOutput().ConnectToSource(outer.GetOutput('result'))
    s.RemovePrim('/World/Console/Looks/Enamel/Surface')
    UsdGeom.Xform.Define(s, '/World/Console')
    block(s, '/World/Console/Housing', (0,.45,0), (2.45,.83,.86), CORAL, housing)
    block(s, '/World/Console/DialPlate', (.37,.5,.441), (1.46,.55,.06), INK)
    tube(s, '/World/Console/MainKnob', (-.68,.48,.54), .24,.17,GOLD,'Z')
    for row,y in enumerate((.39,.61)):
        for i,x in enumerate((-.04,.27,.58,.89)):
            ball(s, f'/World/Console/Indicator{row}_{i}', (x,y,.49),.066,
                 ICE if row == 0 else TEAL, (1,1,.6))
    block(s, '/World/Console/Stand', (0,.02,0), (2.63,.13,1.05), ICE)
    studio(s, (2.8,2.1,5.4), (0,.44,0), 59)
    def resolves(st):
        mat = UsdShade.Material.Get(st, housing.GetPath())
        terminal, _, _ = mat.ComputeSurfaceSource()
        return terminal.GetPath() == shader.GetPath() and [
            value.GetPath() for value in terminal.GetInput('diffuseColor').GetValueProducingAttributes()
        ] == [enamel_input.GetAttr().GetPath()]

    finish(s, 'enamel-console', 'Enamel Control Console', 'Composition',
           ['UsdShade', 'public material inputs', 'nested node graphs', 'material binding'],
           'Select Console → Looks → Enamel. Edit enamelColor or finishRoughness to drive the preview shader through two nested node graphs.',
           {'The surface terminal and color input resolve through both graphs': resolves})


def kiln():
    s = stage('kiln-vent.usda')
    panels = '/World/Vent'
    vent = UsdGeom.Xform.Define(s, panels).GetPrim()
    tile = surface(s, '/World/Looks/Glaze', CORAL, .31)
    accent = surface(s, '/World/Looks/Brass', GOLD, .31, .5)
    safety = surface(s, '/World/Looks/Safety', TEAL, .4)
    mesh = UsdGeom.Mesh.Define(s, panels + '/Tiles')
    cols, rows, step, edge = 7, 5, .34, .025
    points = []
    faces = []
    for row in range(rows):
        for col in range(cols):
            x, y = (col-3)*step, .30+row*step
            faces.extend(range(len(points),len(points)+4))
            points.extend([Gf.Vec3f(x+dx,y+dy,.36) for dx,dy in
                           [(edge,edge),(step-edge,edge),(step-edge,step-edge),(edge,step-edge)]])
    mesh.CreatePointsAttr(points); mesh.CreateFaceVertexCountsAttr([4]*(rows*cols))
    mesh.CreateFaceVertexIndicesAttr(faces); mesh.CreateSubdivisionSchemeAttr('none')
    mesh.CreateDoubleSidedAttr(True)
    paint(mesh, CORAL, tile)
    binding = UsdShade.MaterialBindingAPI(mesh)
    subset = binding.CreateMaterialBindSubset('Inlay', [0,6,28,34])
    subset.GetIndicesAttr().Clear()
    UsdShade.MaterialBindingAPI.Apply(subset.GetPrim()).Bind(accent)
    side = block(s, panels + '/Frame', (.17,1.12,.12), (2.68,2.02,.26), INK)
    back = block(s, panels + '/AirDuct', (.17,1.12,.27), (1.65,1.25,.075), ICE)
    block(s, panels + '/Base', (.17,.055,0), (2.99,.13,1.13), CREAM)
    collection = Usd.CollectionAPI.Apply(vent, 'serviceParts')
    collection.CreateIncludesRel().SetTargets([side.GetPath(),back.GetPath()])
    pattern = vent.GetVariantSets().AddVariantSet('panel')
    vents = [9,11,16,18,23,25]
    for label,holes,indices in [('Glazed', [], [0,6,28,34]), ('Vented', vents,[7,13,21,27]),
                                 ('Service', vents,[0,6,28,34])]:
        pattern.AddVariant(label);pattern.SetVariantSelection(label)
        with pattern.GetVariantEditContext():
            mesh.CreateHoleIndicesAttr().Set(holes)
            subset.GetIndicesAttr().Set(indices)
            if label == 'Service':
                UsdShade.MaterialBindingAPI.Apply(vent).Bind(collection, safety, 'service')
    pattern.SetVariantSelection('Vented')
    studio(s,(2.5,2.7,6.3),(.17,1.06,0),54)

    def service(st):
        st.SetEditTarget(st.GetSessionLayer())
        st.GetPrimAtPath(vent.GetPath()).GetVariantSets().GetVariantSet('panel').SetVariantSelection('Service')
        material, _ = UsdShade.MaterialBindingAPI(st.GetPrimAtPath(back.GetPath())).ComputeBoundMaterial()
        return material.GetPath() == safety.GetPath()

    finish(s, 'kiln-vent', 'Kiln Vent', 'Composition',
           ['material subsets', 'collection binding', 'holeIndices', 'topology variants'],
           'Change Vent → panel. The inlay selects faces for brass. Vented uses holeIndices to remove faces; Service also recolors a collection of backing parts.',
           {'Six authored holes are separate from the four brass subset faces': lambda st:
                list(st.GetAttributeAtPath('/World/Vent/Tiles.holeIndices').Get()) == vents and
                len(st.GetAttributeAtPath('/World/Vent/Tiles/Inlay.indices').Get()) == 4,
            'The service collection resolves the new backing material': service})


def relay_shots():
    geometry = stage('polar-relay/assets/relay-geometry.usda', '/Relay')
    block(geometry, '/Relay/Base', (0,.21,0), (1.28,.40,1.02), INK)
    tube(geometry, '/Relay/Pedestal', (0,.80,0), .19,1.10,ICE)
    head = pose(UsdGeom.Xform.Define(geometry, '/Relay/Head'), (0,1.62,0))
    head.AddRotateYOp().Set(0)
    tube(geometry, '/Relay/Head/Axle', (0,-.21,0), .26,.48,GOLD,'X')
    dish = UsdGeom.Mesh.Define(geometry, '/Relay/Head/Dish')
    steps = 24
    profile = [(0,.095),(.24,.12),(.48,.17),(.71,.28),(.84,.38)]
    points = [Gf.Vec3f(0, 0, profile[0][1])]
    for r,z in profile[1:]:
        points.extend(Gf.Vec3f(r*math.cos(i*math.tau/steps),r*math.sin(i*math.tau/steps),z)
                      for i in range(steps))
    faces = [[0,1+i,1+(i+1)%steps] for i in range(steps)]
    for ring in range(3):
        left = 1 + ring*steps
        right = left + steps
        faces.extend([left+i, right+i, right+(i+1)%steps, left+(i+1)%steps] for i in range(steps))
    dish.CreatePointsAttr(points)
    dish.CreateFaceVertexCountsAttr([len(face) for face in faces])
    dish.CreateFaceVertexIndicesAttr([v for face in faces for v in face])
    dish.CreateSubdivisionSchemeAttr('none'); dish.CreateDoubleSidedAttr(True)
    paint(dish, ICE)
    for i in range(3):
        a = math.tau*i/3
        block(geometry, f'/Relay/Head/FeedSupport{i}', (.17*math.cos(a),.17*math.sin(a),.47),
              (.055,.055,.36), GOLD)
    ball(geometry, '/Relay/Head/Feed', (0,0,.73), .12, INK)
    save(geometry)

    looks = stage('polar-relay/assets/relay-looks.usda', '/Relay')
    for name,col in [('Survey',TEAL),('Rescue',CORAL)]:
        surface(looks, '/Relay/Looks/'+name, col, .28, .27)
    save(looks)
    asset = stage('polar-relay/assets/relay.usda', '/Relay')
    asset.GetRootLayer().subLayerPaths = ['relay-looks.usda']
    prim = asset.GetDefaultPrim()
    Usd.ModelAPI(prim).SetKind('component')
    prim.GetPayloads().AddPayload('relay-geometry.usda', '/Relay')
    trim = prim.GetVariantSets().AddVariantSet('trim')
    for name in ('Survey','Rescue'):
        trim.AddVariant(name);trim.SetVariantSelection(name)
        with trim.GetVariantEditContext():
            target = asset.OverridePrim('/Relay/Head/Dish')
            UsdShade.MaterialBindingAPI.Apply(target).Bind(UsdShade.Material.Get(asset,'/Relay/Looks/'+name))
    trim.SetVariantSelection('Survey')
    save(asset)

    layout = stage('polar-relay/sequence/layout.usda')
    Usd.ModelAPI(layout.GetDefaultPrim()).SetKind('assembly')
    ground = block(layout, '/World/IceShelf', (0,-.14,0), (6.8,.26,3.75), ICE)
    ground.AddRotateYOp().Set(-5)
    for i,(x,y,z) in enumerate([(-2.6,.0,-1.38),(-1.98,.17,-1.29),(-1.45,.0,-1.5),
                               (.2,.04,-1.61),(2.51,.05,-1.25),(2.97,.18,-1.24)]):
        slab = block(layout, f'/World/IceRidge{i}', (x,y,z), (.69,.45,.65), (.64,.76,.80))
        slab.AddRotateXYZOp().Set(Gf.Vec3f(7,19*(i%3),-8))
    for name,x,z,choice in [('SurveyRelay',-1.07,.34,'Survey'),('RescueRelay',1.07,-.32,'Rescue')]:
        station = pose(UsdGeom.Xform.Define(layout, '/World/'+name), (x,0,z)).GetPrim()
        station.GetReferences().AddReference('../assets/relay.usda', '/Relay')
        # This is the composed interface on the asset reference.
        station.GetVariantSets().GetVariantSet('trim').SetVariantSelection(choice)
    save(layout)

    for slug, label, dusk, focal in [('shot010','Polar Relay — Establishing',False,49),
                                     ('shot020','Polar Relay — Signal Lock',True,55)]:
        prefix = f'polar-relay/{slug}/'
        animation = stage(prefix+'animation.usda')
        animated = animation.OverridePrim('/World/SurveyRelay/Head')
        turn = animated.CreateAttribute('xformOp:rotateY', TYPE.Float, custom=False)
        for frame, value in [(1,-25),(25,15 if dusk else 40),(49,-25)]:
            turn.Set(value, frame)
        save(animation)

        lighting = stage(prefix+'lighting.usda')
        light(lighting,'Key',(-38,-18,0),3.1 if dusk else 3.4, (1,.44,.19) if dusk else (.85,.95,1))
        light(lighting,'Fill',(-19,144,0),1.9 if dusk else 1.55, (.34,.54,1) if dusk else (.47,.74,1))
        save(lighting)

        camera = stage(prefix+'camera.usda')
        view(camera, (3.0,2.2,5.1) if dusk else (4.6,3.55,8.8),
             (0,.96,0) if dusk else (0,.72,0), focal=focal)
        save(camera)

        s = stage(prefix+'shot.usda')
        s.GetRootLayer().subLayerPaths = ['camera.usda','lighting.usda','animation.usda','../sequence/layout.usda']
        s.SetStartTimeCode(1); s.SetEndTimeCode(49); s.SetFramesPerSecond(24); s.SetTimeCodesPerSecond(24)

        def payload(st):
            st.Unload('/World/SurveyRelay')
            retained = st.GetPrimAtPath('/World/SurveyRelay') and not st.GetPrimAtPath('/World/SurveyRelay/Base')
            st.Load('/World/SurveyRelay')
            return retained and bool(st.GetPrimAtPath('/World/SurveyRelay/Base'))
        def look(st):
            pair = [('SurveyRelay','Survey'), ('RescueRelay','Rescue')]
            return all(UsdShade.MaterialBindingAPI(st.GetPrimAtPath('/World/'+name+'/Head/Dish'))
                       .ComputeBoundMaterial()[0].GetPrim().GetName() == choice for name,choice in pair)
        def motion(st):
            rotation = st.GetAttributeAtPath('/World/SurveyRelay/Head.xformOp:rotateY')
            return rotation.GetTimeSamples() == [1,25,49] and rotation.Get(13) == (-25 + rotation.Get(25))/2
        finish(s, 'polar-relay-'+slug, label, 'Production',
               ['asset interface', 'payload', 'asset variants', 'shared sequence layout', 'shot lighting', 'shot animation'],
               'Play the shot or scrub the Timeline. In Files, compare each department layer with the shared layout and asset layers.',
               {'The asset interface survives unloading its geometry payload': payload,
                'Each instance resolves its chosen asset look': look,
                'The animation layer supplies interpolated head rotation': motion},
               thumbnailFrame=25)


def sh_pair():
    s = stage('splats/prismatic-jelly.usda')
    dots = []
    for ring in range(12):
        phi = math.pi*(ring+.25)/23
        for i in range(26):
            theta = math.tau*i/26
            dots.append((.63*math.sin(phi)*math.cos(theta), .44*math.cos(phi),.63*math.sin(phi)*math.sin(theta)))
    for strand in range(7):
        x = (strand-3)*.153
        for i in range(12):
            t = i/11
            dots.append((x+.085*math.sin(t*7+strand), -.07-t*.82, .14*math.cos(strand)+.12*math.sin(t*5)))
    def bands(i):
        t = (math.sin(i*.19)+1)/2
        return [(0.15,-.24 + .48*t,.29), (0,.08,0), (-.94,0,.94), (.10,0,-.10)]
    field(s, 'Directional', -1.05, dots, 1, bands)
    field(s, 'DCOnly', 1.05, dots, 0, lambda i: bands(i)[:1])
    base_stands(s)
    camera_pair(s)
    finish(s, 'prismatic-jelly', 'Prismatic Jelly — SH1 and DC', 'Gaussian splats',
           ['ParticleField3DGaussianSplat', 'SH degree 1', 'DC reference'],
           'Orbit around the pair or switch Front and Back cameras. The left jelly changes color with view direction; the right uses the same DC term.',
           {'The fields have matching geometry and DC terms': lambda st:
                list(st.GetAttributeAtPath('/World/Directional/Field.positions').Get()) ==
                list(st.GetAttributeAtPath('/World/DCOnly/Field.positions').Get()) and
                list(st.GetAttributeAtPath('/World/Directional/Field.radiance:sphericalHarmonicsCoefficients').Get())[::4] ==
                list(st.GetAttributeAtPath('/World/DCOnly/Field.radiance:sphericalHarmonicsCoefficients').Get())},
           thumbnailSplatEllipsoids=True, thumbnailCameraLight=True)


def sh_dial():
    s = stage('splats/aurora-dial.usda')
    dots = []
    for track in range(4):
        for i in range(75):
            a = math.tau*i/75
            r = .44 + track*.13 + .04*math.cos(6*a)
            dots.append((r*math.cos(a),r*math.sin(a), .14*math.sin(3*a)+.02*track))
    def bands(i):
        a = math.tau*(i%75)/75
        colors = [( .14*math.cos(a), -.27, .2+.11*math.sin(a))] + [(0,0,0)]*15
        colors[6] = (.48, -.12, -.36)
        colors[8] = (-.38, .23, .20)
        colors[12] = (-.56, 0, .56)
        return colors
    field(s, 'Cubic', -1.05, dots, 3, bands, scale=(.062,.04,.024), rotate=True)
    field(s, 'Quadratic', 1.05, dots, 2, lambda i: bands(i)[:9], scale=(.062,.04,.024), rotate=True)
    base_stands(s)
    camera_pair(s)
    def coefficients(st, name, degree):
        prim = st.GetPrimAtPath('/World/'+name+'/Field')
        values = prim.GetAttribute('radiance:sphericalHarmonicsCoefficients').Get()
        return len(values) == len(dots)*(degree+1)**2 and prim.GetAttribute('radiance:sphericalHarmonicsDegree').Get() == degree
    finish(s, 'aurora-dial', 'Aurora Dial — SH3 and SH2', 'Gaussian splats',
           ['ParticleField3DGaussianSplat', 'SH degree 2', 'SH degree 3', 'anisotropic splats'],
           'Compare the two dials from opposite sides. Both use the same quadratic bands. Only the left adds a cubic band, which changes sign with view direction.',
           {'The cubic dial has sixteen RGB coefficients per splat': lambda st: coefficients(st,'Cubic',3),
            'The quadratic dial has nine RGB coefficients per splat': lambda st: coefficients(st,'Quadratic',2)},
           thumbnailSplatEllipsoids=True, thumbnailCameraLight=True)


def field(s, name, x, dots, degree, bands, scale=(.054,.046,.045), rotate=False):
    base = '/World/' + name
    pose(UsdGeom.Xform.Define(s, base), (x,1.13,0))
    prim = s.DefinePrim(base + '/Field', 'ParticleField3DGaussianSplat')
    positions = [Gf.Vec3f(*p) for p in dots]
    radius = 3*max(scale)
    mins = [min(p[c] for p in positions)-radius for c in range(3)]
    maxs = [max(p[c] for p in positions)+radius for c in range(3)]
    values = [
        ('positions', TYPE.Point3fArray, positions),
        ('extent', TYPE.Float3Array, [Gf.Vec3f(*mins), Gf.Vec3f(*maxs)]),
        ('scales', TYPE.Float3Array, [Gf.Vec3f(*scale)]*len(dots)),
        ('orientations', TYPE.QuatfArray, [
            Gf.Quatf(Gf.Rotation(Gf.Vec3d(0,0,1), i*360/75+90).GetQuat())
            if rotate else Gf.Quatf(1) for i in range(len(dots))]),
        ('opacities', TYPE.FloatArray, [.84]*len(dots)),
        ('radiance:sphericalHarmonicsCoefficients', TYPE.Float3Array,
         [Gf.Vec3f(*c) for i in range(len(dots)) for c in bands(i)]),
    ]
    for key, attr_type, value in values:
        prim.CreateAttribute(key, attr_type, custom=False).Set(value)
    prim.CreateAttribute('radiance:sphericalHarmonicsDegree', TYPE.Int, custom=False,
                         variability=Sdf.VariabilityUniform).Set(degree)


def base_stands(s):
    for key, x, color in [('Left',-1.05,TEAL),('Right',1.05,INK)]:
        block(s, f'/World/{key}Stand', (x,.04,0), (1.72,.12,1.05), color)
        for i in range(3 if key == 'Left' else 1):
            tube(s, f'/World/{key}Marker{i}', (x+(i-1)*.14,.125,.38), .04,.055,GOLD)
    block(s, '/World/Plinth', (0,-.07,0), (3.92,.11,1.18), ICE)


def camera_pair(s):
    view(s, (0,.98,6.5), (0,.92,0), path='/World/Front', focal=54)
    view(s, (0,.98,-6.5), (0,.92,0), path='/World/Back', focal=54)


def signal_expressions():
    asset = stage('signal-box/beacon.usda', '/Beacon')
    layer = asset.GetRootLayer()
    layer.expressionVariables = {'AFTER_DARK': False}
    block(asset, '/Beacon/Pedestal', (0,.53,0), (.51,1.04,.53), INK)
    tube(asset, '/Beacon/Foot', (0,.08,0), .40,.18,ICE)
    block(asset, '/Beacon/Housing', (0,1.24,0), (.62,.58,.56), TEAL)
    tube(asset, '/Beacon/Rim', (0,1.25,.3), .23,.11,GOLD,'Z')
    choices = asset.GetDefaultPrim().GetVariantSets().AddVariantSet('signal')
    for name,col in [('Day', ICE), ('Night', CORAL)]:
        choices.AddVariant(name); choices.SetVariantSelection(name)
        with choices.GetVariantEditContext():
            ball(asset, '/Beacon/'+name+'Lens', (0,1.25,.36), .182,col,(1,1,.43))
    choices.SetVariantSelection('`if(${AFTER_DARK}, "Night", "Day")`')
    save(asset)

    s = stage('signal-box/box.usda')
    s.GetRootLayer().expressionVariables = {'AFTER_DARK': True}
    for i,(x,z) in enumerate([(-1.05,0), (0,.25), (1.05,0)]):
        instance = pose(UsdGeom.Xform.Define(s, f'/World/Beacon{i}'), (x,0,z))
        instance.GetPrim().GetReferences().AddReference('beacon.usda', '/Beacon')
    block(s, '/World/Base', (0,-.055,0), (3.23,.115,1.21), CREAM)
    studio(s, (2.65,2.3,5.6), (0,.70,0), 52)

    def night(st):
        return all(st.GetPrimAtPath(f'/World/Beacon{i}/NightLens') for i in range(3))
    def day(st):
        st.GetSessionLayer().expressionVariables = {'AFTER_DARK': False}
        return all(st.GetPrimAtPath(f'/World/Beacon{i}/DayLens') for i in range(3))
    finish(s, 'signal-box', 'Signal Box — Variable Expressions', 'Composition',
           ['variable expressions', 'layer metadata', 'variant selection'],
           'Inspect AFTER_DARK in Files. Edit it in a copy of the root USDA and reopen the scene to switch all three referenced beacons at once.',
           {'The root variable selects the night branch in all references': night,
            'An override of the shared variable composes the day branches': day})


if __name__ == '__main__':
    for create in (retrofit, finish_menu, radio, enamel, kiln, relay_shots, sh_pair, sh_dial, signal_expressions):
        create()
    for name, value in [('manifest.json', entries), ('native-validation.json',
                        {'openusdVersion': list(Usd.GetVersion()), 'results': validation})]:
        (OUT / name).write_text(json.dumps(value, indent=2) + '\n')
    print(f'Validated {len(entries)} composition workshop samples')
