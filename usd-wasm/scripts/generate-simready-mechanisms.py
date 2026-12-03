"""Author the SimReady mechanism examples in metres, with explicit USD joint frames."""
from math import cos, radians, sin, tau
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


def steam_engine():
    rig = Rig('steam-engine', 'SteamEngine', 'Turn the flywheel through a full revolution. The connecting rod moves the crosshead along the cylinder axis.')
    center = vector((-.95, .72, 0))
    phase, crank, length = radians(28), .26, .92
    pin = center + vector((crank*cos(phase), crank*sin(phase), 0))
    cross = center + vector((crank*cos(phase) + (length**2 - (crank*sin(phase))**2)**.5, 0, 0))
    crank_body, rod, piston = [rig.body(name, at) for name, at in [('Flywheel', center), ('ConnectingRod', pin), ('Crosshead', cross)]]
    rig.plinth((3.45, .20, 1.15), (.02, -.10, 0), (.06, .23, .23))
    rig.box(rig.root, 'FlywheelPedestal', (-.95, .32, -.21), (.33, .64, .29), INK)
    rig.tube(rig.root, 'Cylinder', (1.09, .72, 0), .28, .74, COPPER, 'X')
    for i, x in enumerate((.76, 1.42)):
        rig.tube(rig.root, f'CylinderFlange{i}', (x, .72, 0), .32, .09, BRASS, 'X')
    for z in (-.23, .23):
        rig.bar(rig.root, 'GuideRear' if z < 0 else 'GuideFront', (-.3, .50, z), (.77, .50, z), .041, STEEL)
    rig.bar(rig.root, 'SteamPipe', (1.15, .95, -.02), (1.15, 1.39, -.02), .064, BRASS)
    rig.tube(rig.root, 'Valve', (1.15, 1.39, -.02), .145, .045, RED, 'Y')
    rig.wheel(crank_body, 'Rim', (0, 0, -.14), .59, .13, COPPER, bore=.505)
    rig.tube(crank_body, 'Hub', (0, 0, -.02), .125, .33, BRASS)
    for i in range(6):
        a = i * tau / 6
        rig.bar(crank_body, f'Spoke{i}', (0, 0, -.14), (.53*cos(a), .53*sin(a), -.14), .039, BRASS)
    rig.tube(crank_body, 'Handle', (.53, 0, .04), .07, .19, CREAM)
    rig.bar(crank_body, 'CrankArm', (0, 0, .11), pin - center + vector((0, 0, .11)), .058, STEEL)
    rig.bar(rod, 'Rod', (0, 0, .13), cross - pin + vector((0, 0, .13)), .063, SILVER)
    rig.tube(rod, 'BigEnd', (0, 0, .13), .103, .14, BRASS)
    rig.box(piston, 'Shoe', (0, 0, 0), (.24, .30, .30), TEAL)
    rig.bar(piston, 'PistonRod', (0, 0, 0), (.76, 0, 0), .055, SILVER)
    rig.joint('Crank', 'hinge', None, crank_body, center)
    rig.joint('Guide', 'slide', None, piston, cross, axis='X', limits=(-.57, .06))
    rig.joint('CrankPin', 'hinge', crank_body, rod, pin)
    rig.joint('WristPin', 'hinge', rod, piston, cross)
    rig.save()


def differential():
    rig = Rig('open-differential', 'Differential', 'Turn the pinion to drive both wheels. Turn either half-shaft relative to the carrier and the opposite one counters.')
    carrier, pinion, left, right = [rig.body(name, at) for name, at in [
        ('Carrier', (0, .53, 0)), ('Pinion', (.19, .53, .42)),
        ('LeftAxle', (-.93, .53, 0)), ('RightAxle', (.93, .53, 0)),
    ]]
    rig.plinth((3.03, .14, 1.36), (0, -.07, .08), INK)
    for i, x in enumerate((-.71, .71)):
        rig.box(rig.root, f'BearingStand{i}', (x, .23, 0), (.19, .46, .26), STEEL)
        rig.tube(rig.root, f'Bearing{i}', (x, .53, 0), .111, .14, SILVER, 'X')
    rig.wheel(carrier, 'RingGear', (.21, 0, 0), .355, .13, BRASS, teeth=30, axis='X', bore=.14)
    rig.tube(carrier, 'LeftCap', (-.17, 0, 0), .184, .07, TEAL, 'X')
    for i in range(4):
        a = (i+.5)*tau/4
        y, z = .21*cos(a), .21*sin(a)
        rig.bar(carrier, f'CarrierStandoff{i}', (-.17, y, z), (.23, y, z), .026, TEAL)
    rig.bar(carrier, 'CrossPin', (0, -.185, 0), (0, .185, 0), .038, SILVER)
    for label, sign in [('UpperSpider', 1), ('LowerSpider', -1)]:
        spider = rig.body(label, (0, .53 + sign*.13, 0))
        rig.wheel(spider, 'Gear', (0, 0, 0), .107, .058, BRASS, teeth=8, axis='Y', bore=.038)
        rig.tube(spider, 'Index', (0, sign*.034, .068), .021, .015, COPPER, 'Y')
        rig.joint(label, 'hinge', carrier, spider, rig.origins[spider], axis='Y', mimic=('LeftSplit', sign*1.5, 0))
    rig.wheel(pinion, 'PinionGear', (0, 0, -.08), .203, .105, COPPER, teeth=18, bore=.032)
    rig.tube(pinion, 'InputShaft', (0, 0, .075), .063, .36, STEEL)
    rig.bar(pinion, 'InputCrank', (0, 0, .255), (0, .22, .255), .036, COPPER)
    rig.tube(pinion, 'InputHandle', (0, .22, .30), .049, .11, CREAM)
    for sign, axle, color in [(-1, left, TEAL), (1, right, BLUE)]:
        rig.tube(axle, 'HalfShaft', (-sign*.37, 0, 0), .062, .79, SILVER, 'X')
        rig.wheel(axle, 'SideGear', (-sign*.76, 0, 0), .133, .08, SILVER, teeth=12, axis='X', bore=.047)
        rig.wheel(axle, 'Tire', (0, 0, 0), .45, .22, INK, teeth=24, axis='X', bore=.35)
        rig.tube(axle, 'Rim', (0, 0, 0), .359, .16, color, 'X')
        for i in range(5):
            a = i*tau/5
            rig.tube(axle, f'Lug{i}', (sign*.095, .23*cos(a), .23*sin(a)), .045 if i else .073, .045, CREAM if i else BRASS, 'X')
    rig.joint('Input', 'hinge', None, pinion, rig.origins[pinion])
    rig.joint('Ring', 'hinge', None, carrier, rig.origins[carrier], axis='X', mimic=('Input', -.6, 0))
    rig.joint('LeftSplit', 'hinge', carrier, left, rig.origins[left], axis='X')
    rig.joint('RightSplit', 'hinge', carrier, right, rig.origins[right], axis='X', mimic=('LeftSplit', -1, 0))
    rig.save()


def inspection_arm():
    rig = Rig('inspection-arm', 'InspectionArm', 'A seven-joint inspection arm with a telescoping wrist and a fixed camera head. Drag the head around the reach boundary.')
    points = [(0,.18,0), (0,.43,0), (.34,.88,0), (.69,1.13,0), (1.00,1.02,0), (1.29,.87,0), (1.54,.87,0), (1.75,.76,0)]
    names = ['Turret','Shoulder','Elbow','Forearm','WristExtension','WristRoll','WristPitch','CameraHead']
    parts = [rig.body(name, point) for name, point in zip(names, points)]
    rig.plinth((2.35,.17,1.21), (.48,-.09,0), STEEL)
    rig.tube(rig.root, 'Pedestal', (0,.09,0), .32, .18, INK, 'Y')
    axes = ['Y','Z','Z','X','X','X','Z']
    joint_names = ['BaseYaw','ShoulderPitch','ElbowPitch','ForearmRoll','Extension','ToolRoll','ToolPitch']
    for i, (part, name) in enumerate(zip(parts, joint_names)):
        rig.bar(part, 'Beam', (0,0,0), vector(points[i+1])-vector(points[i]), .074 if i < 3 else .049, BLUE if i % 2 == 0 else TEAL)
        rig.tube(part, 'JointHousing', (0,0,0), .125 if i < 3 else .087, .13, BRASS, axes[i])
        parent = parts[i-1] if i else None
        kind = 'slide' if i == 4 else 'hinge'
        rig.joint(name, kind, parent, part, points[i], axis=axes[i], limits=(-.1,.38) if i == 4 else (-145,145))
    rig.box(parts[-1], 'CameraCasing', (.045,-.025,0), (.27,.22,.21), INK)
    rig.tube(parts[-1], 'Lens', (.19,-.025,0), .076, .071, SILVER, 'X')
    rig.tube(parts[-1], 'Glass', (.232,-.025,0), .054, .012, BLUE, 'X')
    rig.joint('CameraMount', 'fixed', parts[-2], parts[-1], points[-1])
    rig.save()


def spherical_gantry():
    rig = Rig('spherical-gantry', 'Gantry', 'Move the trolley and hoist, then pose the pendant on its ball joint. The X rail is authored in reverse and the stage uses centimetres.', .01)
    trolley = rig.body('Trolley',(0,1.36,0))
    cable = rig.body('Hoist',(0,.92,0))
    hook = rig.body('Pendant',(0,.64,0))
    rig.plinth((2.45,.17,.96),color=(.094,.14,.27))
    for i, x in enumerate((-1.03,1.03)):
        rig.box(rig.root, f'Tower{i}', (x,.66,0), (.145,1.32,.29), RED)
    rig.box(rig.root,'Header',(0,1.37,0),(2.21,.17,.31),RED)
    for i, z in enumerate((-.195,.195)):
        rig.bar(rig.root,f'TrolleyRail{i}',(-1.04,1.28,z),(1.04,1.28,z),.029,SILVER)
    rig.box(trolley,'DriveHousing',(0,0,0),(.30,.23,.49),BRASS)
    rig.bar(cable,'Rod',(0,.41,0),(0,-.28,0),.044,STEEL)
    rig.tube(cable,'Coupler',(0,-.28,0),.095,.118,BRASS,'Y')
    rig.box(hook,'PendantBody',(0,-.18,0),(.177,.37,.17),BLUE)
    rig.tube(hook,'SwivelMarker',(.085,-.25,0),.077,.038,CREAM,'X')
    rig.joint('Rail', 'slide', trolley, None, rig.origins[trolley], axis='X', limits=(-.74,.74))
    rig.joint('Lift', 'slide', trolley, cable, rig.origins[cable], axis='Y', limits=(-.26,.24))
    rig.joint('Swivel', 'ball', cable, hook, rig.origins[hook], axis='Y', limits=(32,32))
    rig.save()


def gearbox():
    rig = Rig('reduction-gearbox', 'Gearbox', 'Turn the red input. Two reductions produce a four-to-one output ratio. The output stops limit the input after more than a full turn.')
    shafts = [rig.body(name,(x,.63,0)) for name,x in [('InputShaft',-.86),('IntermediateShaft',-.25),('OutputShaft',.62)]]
    rig.plinth((2.84,.17,1.04),color=(.24,.15,.35))
    for i, (shaft, radii, color) in enumerate(zip(shafts, [(.206,),(.421,.286),(.583,)], [COPPER,BRASS,TEAL])):
        x = rig.origins[shaft][0]
        rig.box(rig.root,f'Stand{i}',(x,.27,-.26),(.17,.55,.26),INK)
        rig.tube(shaft,'Hub',(0,0,0),.071,.65,SILVER)
        for j, radius in enumerate(radii):
            z = .20 if i == 0 or i == 1 and j == 0 else -.04
            rig.wheel(shaft,f'Gear{j}',(0,0,z),radius,.137,color,teeth=14 if radius < .31 else 28,bore=radius*.51)
            for k in range(4):
                a = k*tau/4
                rig.bar(shaft,f'Spoke{j}_{k}',(0,0,z),(.6*radius*cos(a),.6*radius*sin(a),z),.048,color)
        rig.bar(shaft,'Index',(0,0,.331),(0,.14,.331),.028,CREAM)
    rig.joint('Input','hinge',None,shafts[0],rig.origins[shafts[0]])
    rig.joint('Intermediate','hinge',None,shafts[1],rig.origins[shafts[1]],mimic=('Input',-.5,30),rest=30)
    rig.joint('Output','hinge',None,shafts[2],rig.origins[shafts[2]],limits=(-130,130),mimic=('Intermediate',-.5,15))
    rig.save()


def scissor_lift():
    rig = Rig('scissor-lift', 'ScissorLift', 'Drag the platform up and down. Two loops keep it level as the upper and lower shoes slide along their rails.')
    a,b,c,d = [vector(p) for p in [(-.65,.22,0),(.65,.22,0),(-.65,1.08,0),(.65,1.08,0)]]
    rising, falling, shoe, upper, platform = [rig.body(name, at) for name, at in [
        ('RisingArm',a),('FallingArm',b),('BottomShoe',b),('TopShoe',d),('Platform',c),
    ]]
    rig.plinth((2.48,.21,.9),color=INK)
    rig.box(rig.root,'LowerRail',(0,.13,0),(2.20,.12,.39),STEEL)
    for side,z in [('Front',.19),('Rear',-.19)]:
        offset = vector((0,0,z))
        rig.bar(rising,side,offset,d-a+offset,.075,BLUE)
        rig.bar(falling,side,offset*.58,c-b+offset*.58,.075,RED)
    rig.tube(rising,'CrossPin',(d-a)*.5,.099,.445,BRASS)
    rig.box(shoe,'Runner',(0,0,0),(.24,.18,.37),TEAL)
    rig.box(upper,'Runner',(0,0,0),(.24,.18,.37),TEAL)
    rig.box(platform,'Deck',(.65,.16,0),(2.10,.17,.92),BRASS)
    rig.box(platform,'TopRail',(.65,0,0),(1.99,.09,.28),STEEL)
    for i in range(4):
        rig.box(platform,f'DeckStrip{i}',(.19+.31*i,.252,.34),(.13,.009,.075),INK)
    rig.joint('LeftFoot','hinge',None,rising,a)
    rig.joint('BottomTravel','slide',None,shoe,b,axis='X',limits=(-1.05,.17))
    rig.joint('RightFoot','hinge',shoe,falling,b)
    rig.joint('CenterPin','hinge',rising,falling,(a+d)*.5)
    rig.joint('TopShoePin','hinge',rising,upper,d)
    rig.joint('TopTravel','slide',platform,upper,d,axis='X',limits=(-1.05,.17))
    rig.joint('TopPlatformPin','hinge',falling,platform,c)
    rig.save()


if __name__ == '__main__':
    for build in (steam_engine, differential, inspection_arm, spherical_gantry, gearbox, scissor_lift):
        build()
