"""Geometry and joint frames for the native USD SimReady sample generators."""
from math import cos, sin, tau
from pathlib import Path

from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics

DEST = Path(__file__).resolve().parents[1] / 'tests/fixtures/simready'
INK = (.055, .09, .12)
STEEL = (.29, .41, .47)
SILVER = (.72, .79, .79)
TEAL = (.11, .56, .57)
BRASS = (.91, .54, .16)
COPPER = (.72, .24, .12)
CREAM = (.90, .86, .65)
RED = (.80, .24, .18)
BLUE = (.19, .40, .78)
AXIS = {'X': (1, 0, 0), 'Y': (0, 1, 0), 'Z': (0, 0, 1)}


def vector(values):
    return Gf.Vec3d(*values)


class Rig:
    def __init__(self, filename, name, doc, meters_per_unit=1):
        self.stage = Usd.Stage.CreateNew(str(DEST / (filename + '.usda')))
        self.stage.GetRootLayer().documentation = doc
        self.stage.GetRootLayer().customLayerData = {'SimReady_Metadata': {'category': 'mechanism fixture'}}
        UsdGeom.SetStageUpAxis(self.stage, 'Y')
        UsdGeom.SetStageMetersPerUnit(self.stage, meters_per_unit)
        self.units = 1 / meters_per_unit
        self.root = '/' + name
        self.stage.SetDefaultPrim(UsdGeom.Xform.Define(self.stage, self.root).GetPrim())
        UsdGeom.Scope.Define(self.stage, self.root + '/Joints')
        self.origins = {None: Gf.Vec3d(0)}

    def body(self, name, origin=(0, 0, 0)):
        path = self.root + '/' + name
        prim = UsdGeom.Xform.Define(self.stage, path)
        self.origins[path] = vector(origin)
        if self.origins[path].GetLength():
            prim.AddTranslateOp().Set(self.origins[path] * self.units)
        UsdPhysics.RigidBodyAPI.Apply(prim.GetPrim())
        return path

    def place(self, shape, at, color):
        if vector(at).GetLength():
            shape.AddTranslateOp().Set(vector(at) * self.units)
        shape.CreateDisplayColorAttr([color])
        return shape

    def box(self, parent, name, at, size, color, angle=0):
        shape = UsdGeom.Cube.Define(self.stage, parent + '/' + name)
        shape.CreateSizeAttr(1)
        self.place(shape, at, color)
        if angle:
            shape.AddRotateZOp().Set(angle)
        shape.AddScaleOp().Set(vector(size) * self.units)

    def tube(self, parent, name, at, radius, length, color, axis='Z'):
        shape = self.place(UsdGeom.Cylinder.Define(self.stage, parent + '/' + name), at, color)
        shape.CreateAxisAttr(axis)
        shape.CreateRadiusAttr(radius * self.units)
        shape.CreateHeightAttr(length * self.units)
        return shape

    def sphere(self, parent, name, at, radius, color):
        shape = self.place(UsdGeom.Sphere.Define(self.stage, parent + '/' + name), at, color)
        shape.CreateRadiusAttr(radius * self.units)
        return shape

    def bar(self, parent, name, start, end, radius, color):
        a, b = vector(start), vector(end)
        span = b - a
        shape = self.tube(parent, name, (a + b) * .5, radius, span.GetLength(), color)
        rotation = Gf.Rotation(Gf.Vec3d(0, 0, 1), span.GetNormalized()).GetQuat()
        shape.AddOrientOp().Set(Gf.Quatf(rotation))

    def wheel(self, parent, name, at, radius, width, color, *, teeth=0, axis='Z', bore=0):
        # An annulus with an optional toothed outer edge. Each gear is one mesh.
        sides = 48 if not teeth else teeth * 4
        points, counts, faces = [], [], []
        for z, inner in [(-width/2, False), (width/2, False), (-width/2, True), (width/2, True)]:
            for i in range(sides):
                angle = tau * i / sides
                r = bore if inner else radius * (.86 if teeth and i % 4 in (0, 3) else 1)
                x, y = r * cos(angle), r * sin(angle)
                point = {'X': (z, x, y), 'Y': (y, z, x), 'Z': (x, y, z)}[axis]
                points.append(Gf.Vec3f(*(coordinate * self.units for coordinate in point)))
        for i in range(sides):
            a, b, n = i, (i + 1) % sides, sides
            for face in [(a, b, b+n, a+n), (a+n, b+n, b+3*n, a+3*n),
                         (a+3*n, b+3*n, b+2*n, a+2*n), (a+2*n, b+2*n, b, a)]:
                counts.append(4)
                faces.extend(face)
        shape = self.place(UsdGeom.Mesh.Define(self.stage, parent + '/' + name), at, color)
        shape.CreatePointsAttr(points)
        shape.CreateFaceVertexCountsAttr(counts)
        shape.CreateFaceVertexIndicesAttr(faces)
        shape.CreateSubdivisionSchemeAttr('none')
        shape.CreateExtentAttr(UsdGeom.PointBased.ComputeExtent(points))

    def joint(self, name, kind, parent, child, anchor, *, axis='Z', limits=None, mimic=None, rest=0):
        schema = {'fixed': UsdPhysics.FixedJoint, 'hinge': UsdPhysics.RevoluteJoint,
                  'slide': UsdPhysics.PrismaticJoint, 'ball': UsdPhysics.SphericalJoint}[kind]
        joint = schema.Define(self.stage, self.root + '/Joints/' + name)
        if parent:
            joint.CreateBody0Rel().SetTargets([parent])
        if child:
            joint.CreateBody1Rel().SetTargets([child])
        joint.CreateLocalPos0Attr(Gf.Vec3f((vector(anchor) - self.origins[parent]) * self.units))
        joint.CreateLocalPos1Attr(Gf.Vec3f((vector(anchor) - self.origins[child]) * self.units))
        if kind != 'fixed':
            joint.CreateAxisAttr(axis)
        if limits and kind == 'ball':
            joint.CreateConeAngle0LimitAttr(limits[0])
            joint.CreateConeAngle1LimitAttr(limits[1])
        elif limits:
            unit = self.units if kind == 'slide' else 1
            joint.CreateLowerLimitAttr(limits[0] * unit)
            joint.CreateUpperLimitAttr(limits[1] * unit)
        if rest:
            joint.CreateLocalRot0Attr(Gf.Quatf(Gf.Rotation(vector(AXIS[axis]), -rest).GetQuat()))
        if mimic:
            source, multiplier, offset = mimic
            prim = joint.GetPrim()
            prim.AddAppliedSchema('PhysxMimicJointAPI:rotX')
            prefix = 'physxMimicJoint:rotX:'
            prim.CreateRelationship(prefix + 'referenceJoint', custom=False).SetTargets([self.root + '/Joints/' + source])
            prim.CreateAttribute(prefix + 'referenceJointAxis', Sdf.ValueTypeNames.Token,
                                 custom=False, variability=Sdf.VariabilityUniform).Set('rotX')
            for name, value in [('gearing', -multiplier), ('offset', -offset), ('naturalFrequency', -1), ('dampingRatio', -1)]:
                prim.CreateAttribute(prefix + name, Sdf.ValueTypeNames.Float, custom=False).Set(value)
        return joint

    def plinth(self, size, at=(0, -.09, 0), color=INK):
        self.box(self.root, 'Plinth', at, size, color)

    def save(self):
        layer = self.stage.GetRootLayer()
        Path(layer.realPath).write_text(layer.ExportToString().rstrip('\n') + '\n', encoding='utf-8')
