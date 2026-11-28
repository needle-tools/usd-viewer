#!/usr/bin/env python3
"""Check the authored outcomes in the USD Concepts lessons with native OpenUSD."""

import json
import math
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdUtils


FIXTURES = Path(__file__).resolve().parents[1] / 'tests/fixtures'
MANIFEST = FIXTURES / 'coverage/usd-lessons/manifest.json'


def color(prim):
    return UsdGeom.PrimvarsAPI(prim).FindPrimvarWithInheritance('displayColor').ComputeFlattened()[0]


def layer_strength(stage):
    prims = [stage.GetPrimAtPath(f'/World/{name}') for name in ('BaseOnly', 'Inherits', 'Local')]
    for prim in prims:
        assert math.isclose(UsdGeom.Sphere(prim).GetRadiusAttr().Get(), .66)
    for prim, channel in zip(prims, (2, 1, 0)):
        rgb = color(prim)
        assert rgb[channel] == max(rgb)
    assert all(stage.GetPrimAtPath(f'/World/{name}').IsAbstract() for name in ('Base', 'Polish'))


def payload(stage):
    children = ('/World/Referenced/Tank', '/World/Payload/Tank')
    assert all(stage.GetPrimAtPath(path).IsA(UsdGeom.Cylinder) for path in children)
    stage.Unload('/World/Payload')
    assert stage.GetPrimAtPath(children[0])
    assert not stage.GetPrimAtPath(children[1])
    assert stage.GetPrimAtPath('/World/Dock')
    stage.Load('/World/Payload')
    assert stage.GetPrimAtPath(children[1])


def relocated(stage):
    assert not stage.GetPrimAtPath('/World/Serviced/Lens')
    for base, part in [('Original', 'Lens'), ('Serviced', 'Receiver')]:
        target = Sdf.Path(f'/World/{base}/{part}')
        assert stage.GetPrimAtPath(target).IsA(UsdGeom.Sphere)
        prim = stage.GetPrimAtPath(target.GetParentPath())
        assert prim.GetRelationship('servicePart').GetTargets() == [target]
        assert prim.GetAttribute('feed').GetConnections() == [target.AppendProperty('signal')]


def target_lists(stage):
    root = stage.GetDefaultPrim()
    assert root.GetRelationship('selected').GetTargets() == [Sdf.Path('/World/Beacon'), Sdf.Path('/World/Lever')]
    assert root.GetRelationship('replaced').GetTargets() == [Sdf.Path('/World/Beacon')]
    relation = root.GetRelationship('forwarding')
    assert relation.GetTargets() == [Sdf.Path('/World.original')]
    assert relation.GetForwardedTargets() == [Sdf.Path('/World/Gauge')]


def activation(stage):
    hidden = stage.GetPrimAtPath('/World/Hidden/Glass')
    assert UsdGeom.Imageable(hidden).ComputeVisibility() == UsdGeom.Tokens.invisible
    inactive = stage.GetPrimAtPath('/World/Inactive')
    assert not inactive.IsActive()
    assert not stage.GetPrimAtPath('/World/Inactive/Glass')
    inactive.SetActive(True)
    assert stage.GetPrimAtPath('/World/Inactive/Glass')


def value_blocks(stage):
    animated = stage.GetAttributeAtPath('/World/Animated.xformOp:translateY')
    parked = stage.GetAttributeAtPath('/World/Parked.xformOp:translateY')
    blocked = stage.GetAttributeAtPath('/World/Blocked.radius')
    assert animated.Get() == parked.Get() == .72
    assert animated.Get(25) == 1.32 and parked.Get(25) == .72
    assert blocked.Get() is None and blocked.Get(25) == 1
    assert not blocked.GetTimeSamples() and not parked.GetTimeSamples()


def splines(stage):
    linear = stage.GetAttributeAtPath('/World/LinearKeys.xformOp:translateX')
    curve = stage.GetAttributeAtPath('/World/EaseCurve.xformOp:translateX')
    assert curve.HasSpline()
    assert all(math.isclose(curve.Get(t), linear.Get(t)) for t in (1, 13, 25, 49))
    assert curve.Get(7) < linear.Get(7)
    assert curve.Get(19) > linear.Get(19)


def stable_ids(stage):
    markers = UsdGeom.PointInstancer.Get(stage, '/World/Markers')
    assert list(markers.GetIdsAttr().Get()) == [101, 205, 309, 412]
    assert len(markers.GetPrototypesRel().GetTargets()) == 2
    assert list(markers.ComputeMaskAtTime(17)) == [True, False, True, True]
    assert list(markers.ComputeMaskAtTime(33)) == [True, True, False, True]
    assert all(markers.ComputeMaskAtTime(49))  # An empty mask includes every ID.


def inherited_primvar(stage):
    root_color = color(stage.GetDefaultPrim())
    for path in ('/World/Inherited', '/World/Intermediate/Leaf'):
        assert color(stage.GetPrimAtPath(path)) == root_color
    assert color(stage.GetPrimAtPath('/World/Override')) != root_color


def anchored_paths(stage):
    for name, shape in [('Amber', UsdGeom.Cube), ('Teal', UsdGeom.Sphere)]:
        tile = stage.GetPrimAtPath(f'/World/{name}/Tile')
        assert tile.IsA(shape)
        badge, crate = tile.GetPrimStack()
        assert badge.referenceList.prependedItems[0].assetPath == './tile.usdc'
        assert Path(badge.layer.realPath).parent == Path(crate.layer.realPath).parent
        assert Path(crate.layer.realPath).parent.name == name.lower()


def clipping(stage):
    full, short = (UsdGeom.Camera.Get(stage, '/World/' + name).GetCamera() for name in ('FullRange', 'MiddleOnly'))
    assert full.transform == short.transform
    for name, in_short in [('Near', False), ('Middle', True), ('Far', False)]:
        ball = UsdGeom.Sphere.Get(stage, '/World/' + name)
        center = ball.ComputeLocalToWorldTransform(Usd.TimeCode.Default()).ExtractTranslation()
        distance = -full.transform.GetInverse().Transform(Gf.Vec3d(center))[2]
        radius = ball.GetRadiusAttr().Get()
        for camera, intersects in [(full, True), (short, in_short)]:
            assert (camera.clippingRange.min < distance + radius and distance - radius < camera.clippingRange.max) == intersects


def collection_excludes(stage):
    collection = Usd.CollectionAPI(stage.GetDefaultPrim(), 'Painted')
    included = collection.ComputeMembershipQuery()
    for path, coated in [('/World/Tray/Painted', True), ('/World/Tray/Bare', False), ('/World/Outside', False)]:
        assert included.IsPathIncluded(Sdf.Path(path)) == coated
        material, _ = UsdShade.MaterialBindingAPI(stage.GetPrimAtPath(path)).ComputeBoundMaterial()
        assert bool(material) == coated


CHECKS = {
    'layer-strength': layer_strength,
    'reference-payload': payload,
    'relocated-lens': relocated,
    'target-lists': target_lists,
    'activation': activation,
    'value-blocks': value_blocks,
    'splines': splines,
    'stable-ids': stable_ids,
    'inherited-primvar': inherited_primvar,
    'anchored-paths': anchored_paths,
    'clipping-range': clipping,
    'collection-excludes': collection_excludes,
}


def main():
    entries = json.loads(MANIFEST.read_text())
    assert {entry['id'] for entry in entries} == {'lesson-' + slug for slug in CHECKS}
    for entry in entries:
        root = str(FIXTURES / entry['root'])
        stage = Usd.Stage.Open(root)
        assert stage and stage.GetDefaultPrim() and not stage.GetCompositionErrors(), entry['id']
        layers, assets, unresolved = UsdUtils.ComputeAllDependencies(root)
        paths = {Path(layer.realPath) for layer in layers} | {Path(asset) for asset in assets}
        assert not unresolved and paths == {FIXTURES / name for name in entry['files']}, (entry['id'], paths, unresolved)
        try:
            CHECKS[entry['id'].removeprefix('lesson-')](stage)
        except AssertionError as error:
            raise AssertionError(entry['id']) from error
        print(entry['id'])


if __name__ == '__main__':
    main()
