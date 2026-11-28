#!/usr/bin/env python3
"""Author The Night Shift, an original clockwork observatory vignette."""
import math
from pathlib import Path
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdShade

OUTPUT = Path(__file__).resolve().parents[1] / 'tests/fixtures/coverage/cinematography/flagship/night-shift.usda'
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
stage = Usd.Stage.CreateInMemory()
stage.SetStartTimeCode(1)
stage.SetEndTimeCode(97)
stage.SetTimeCodesPerSecond(24)
stage.SetFramesPerSecond(24)
UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
UsdGeom.SetStageMetersPerUnit(stage, 1)
world = UsdGeom.Xform.Define(stage, '/World')
stage.SetDefaultPrim(world.GetPrim())
world.GetPrim().SetDocumentation('The Night Shift. A clockwork owl keeps watch over a miniature observatory.')
UsdGeom.Scope.Define(stage, '/World/Materials')


def material(name, color, metal=0, gloss=.38, glow=0):
    path = '/World/Materials/' + name
    mat = UsdShade.Material.Define(stage, path)
    shader = UsdShade.Shader.Define(stage, path + '/Surface')
    shader.CreateIdAttr('UsdPreviewSurface')
    for key, typ, value in [
        ('diffuseColor', Sdf.ValueTypeNames.Color3f, color),
        ('metallic', Sdf.ValueTypeNames.Float, metal),
        ('roughness', Sdf.ValueTypeNames.Float, gloss),
        ('emissiveColor', Sdf.ValueTypeNames.Color3f, tuple(x * glow for x in color)),
    ]:
        shader.CreateInput(key, typ).Set(value)
    mat.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), 'surface')
    return mat, color


teal = material('PeacockEnamel', (.027,.27,.28), .32)
mint = material('Verdigris', (.13,.53,.46), .25)
navy = material('MidnightLacquer', (.014,.033,.082), .02, .80)
wood = material('PolishedWalnut', (.21,.064,.032), .14)
brass = material('SatinBrass', (.68,.35,.095), .55)
copper = material('HammeredCopper', (.60,.18,.062), .44)
ivory = material('Parchment', (.94,.75,.44), .08)
amber = material('LampGlass', (.99,.49,.095), .1,.24,.52)
black = material('Obsidian', (.007,.016,.024), .24,.15)
star = material('Starlight', (.61,.84,.95), .05,.25,.7)


def xform(path, pos, rot=None, scale=None):
    xf = UsdGeom.Xform.Define(stage, path)
    xf.AddTranslateOp().Set(Gf.Vec3d(*pos))
    if rot:
        xf.AddRotateXYZOp().Set(rot)
    if scale:
        xf.AddScaleOp().Set(scale)
    return xf


def finish(shape, mat, pos, rot, scale):
    shape.AddTranslateOp().Set(Gf.Vec3d(*pos))
    if rot:
        shape.AddRotateXYZOp().Set(rot)
    if scale:
        shape.AddScaleOp().Set(scale)
    UsdShade.MaterialBindingAPI.Apply(shape.GetPrim()).Bind(mat[0])
    shape.CreateDisplayColorAttr([mat[1]])
    return shape


def egg(path, pos, scale, mat, rot=None):
    if max(scale) > .30:
        shape = UsdGeom.Mesh.Define(stage, path)
        segments, rings = 32, 20
        points = [(0,-1,0)]
        for j in range(1, rings):
            lat = math.pi * (j / rings - .5)
            for i in range(segments):
                lon = math.tau*i/segments
                points.append((math.cos(lat)*math.cos(lon), math.sin(lat), math.cos(lat)*math.sin(lon)))
        points.append((0,1,0))
        faces = []
        for i in range(segments):
            k = (i+1) % segments
            faces.append((0,1+i,1+k))
            for j in range(rings-2):
                a, b = 1+j*segments+i, 1+j*segments+k
                faces.append((a,a+segments,b+segments,b))
            a = 1+(rings-2)*segments
            faces.append((a+i,len(points)-1,a+k))
        shape.CreatePointsAttr(points)
        shape.CreateNormalsAttr(points)
        shape.SetNormalsInterpolation('vertex')
        shape.CreateFaceVertexCountsAttr([len(face) for face in faces])
        shape.CreateFaceVertexIndicesAttr([index for face in faces for index in face])
        shape.CreateSubdivisionSchemeAttr('none')
    else:
        shape = UsdGeom.Sphere.Define(stage, path)
        shape.CreateRadiusAttr(1)
    return finish(shape, mat, pos, rot, scale)


def drum(path, pos, radius, height, mat, axis='Y', rot=None):
    # Explicit normals preserve crisp rims and smooth turned surfaces in Storm.
    shape = UsdGeom.Mesh.Define(stage, path)
    points, normals, indices = [], [], []
    segments = 96 if radius > 1 else 40

    def orient(x, y, z):
        return {'X': (y,-x,z), 'Y': (x,y,z), 'Z': (x,-z,y)}[axis]

    for band, y in enumerate((-height/2, height/2, -height/2, height/2)):
        for i in range(segments):
            angle = i * math.tau / segments
            x, z = math.cos(angle), math.sin(angle)
            points.append(orient(radius*x,y,radius*z))
            normals.append(orient(x,0,z) if band < 2 else orient(0, -1 if band == 2 else 1, 0))
    for i in range(segments):
        j = (i + 1) % segments
        indices.extend((i,i+segments,j+segments,j))
    indices.extend(range(2*segments,3*segments))
    indices.extend(reversed(range(3*segments,4*segments)))
    shape.CreatePointsAttr(points)
    shape.CreateNormalsAttr(normals)
    shape.SetNormalsInterpolation('vertex')
    shape.CreateFaceVertexCountsAttr([4]*segments+[segments,segments])
    shape.CreateFaceVertexIndicesAttr(indices)
    shape.CreateSubdivisionSchemeAttr('none')
    return finish(shape, mat, pos, rot, None)


def wire(path, points, width, mat):
    shape = UsdGeom.BasisCurves.Define(stage, path)
    shape.CreateTypeAttr('linear')
    shape.CreateCurveVertexCountsAttr([len(points)])
    shape.CreatePointsAttr(points)
    shape.CreateWidthsAttr([width])
    shape.SetWidthsInterpolation('constant')
    return finish(shape, mat, (0,0,0), None, None)


def animate(attr, samples):
    attr.Set(samples[0][1])
    for frame, value in samples:
        attr.Set(value, frame)


# The turned base carries a clock dial and a painted celestial chart.
base = '/World/Observatory'
xform(base,(0,0,0))
for name, y, radius, height, mat in [
    ('Foot',.08,2.61,.16,navy),('LowerBead',.19,2.62,.085,brass),
    ('Apron',.36,2.57,.28,wood),('UpperBead',.53,2.62,.085,brass),
    ('Deck',.59,2.53,.07,teal),
]:
    drum(base+'/'+name,(0,y,0),radius,height,mat)
for i in range(60):
    theta = i*math.tau/60
    egg(base+'/DialMark%02d'%i,(2.577*math.sin(theta),.36,2.577*math.cos(theta)),
        (.023,.082 if i%5==0 else .029,.023),brass)
# A compass rose inlaid into the deck anchors the view from above.
for i in range(16):
    angle = math.tau*i/16
    radius = 1.92 if i%4==0 else 2.15
    triangle = [(r*math.sin(angle+a),.631,r*math.cos(angle+a)) for r,a in
                [(2.34,-.025),(radius,0),(2.34,.025),(2.34,-.025)]]
    wire(base+'/Compass%d'%i,triangle,.014,brass)
wire(base+'/CompassRing',[(2.36*math.sin(j*math.tau/120),.631,2.36*math.cos(j*math.tau/120)) for j in range(121)],.016,brass)
chart=base+'/SkyDial'
xform(chart,(0,2.62,-1.05))
for name,z,radius,depth,mat in [('Case',0,2.19,.15,brass),('Rim',.087,2.12,.045,copper),('Face',.124,2.04,.04,navy)]:
    drum(chart+'/'+name,(0,0,z),radius,depth,mat,'Z')
for i,radius in enumerate((1.57,1.91,1.98)):
    wire(chart+'/Orbit%d'%i,[(radius*math.cos(j*math.tau/120),radius*math.sin(j*math.tau/120),.154) for j in range(121)],.012,brass)
for i in range(48):
    a=i*math.tau/48
    wire(chart+'/Minute%02d'%i,[(r*math.cos(a),r*math.sin(a),.156) for r in (1.80 if i%4==0 else 1.865,1.91)],.018,ivory)
for i, points in enumerate([
    [(-1.63,.32),(-1.51,.77),(-1.17,1.04),(-.93,.90),(-.65,1.31)],
    [(-.34,1.47),(.03,1.27),(.31,1.58),(.69,1.28),(.98,1.47)],
    [(1.27,.85),(1.62,.60),(1.48,.23),(1.71,-.14)],
]):
    wire(chart+'/Constellation%d'%i,[(x,y,.165) for x,y in points],.012,mint)
    for j,(x,y) in enumerate(points):
        egg(chart+'/Star%d_%d'%(i,j),(x,y,.18),(.048,.048,.018),star)

# The owl is assembled like a wind-up toy, with overlapping enamel breast plates.
owl=base+'/Keeper'
xform(owl,(-.60,.64,.38))
for side in (-1,1):
    for i in range(3):
        egg(owl+'/Toe%d_%d'%(side+1,i),(side*.34+(i-1)*.105,.105,.16),(.075,.083,.22),brass)
egg(owl+'/Breast',(0,.91,0),(.74,.86,.55),teal)
for row,count in enumerate((3,4,3)):
    for i in range(count):
        x=(i-(count-1)/2)*.215
        y=1.11-row*.22
        z=.53*math.sqrt(max(.1,1-(x/.74)**2-((y-.91)/.86)**2))
        egg(owl+'/Plume%d_%d'%(row,i),(x,y,z),(.132,.168,.057),mint if row!=1 else teal)
for side in (-1,1):
    label='Port' if side<0 else 'Starboard'
    egg(owl+'/'+label+'Wing',(side*.64,.98,.02),(.26,.67,.39),copper,(0,0,side*16))
    for i in range(3):
        egg(owl+'/'+label+'Quill%d'%i,(side*(.66+i*.035),.82+i*.096,.26-i*.031),
            (.068,.29,.07),brass,(0,0,side*(19+i*4)))
head=owl+'/Head'
pivot=xform(head,(0,1.65,0))
animate(pivot.AddRotateYOp(),[(1,-9),(19,-9),(37,16),(51,25),(69,10),(89,-9),(97,-9)])
egg(head+'/Mask',(0,.16,0),(.85,.60,.58),teal)
for side in (-1,1):
    label='Left' if side<0 else 'Right'
    egg(head+'/'+label+'Tuft',(side*.53,.58,-.04),(.19,.39,.23),copper,(0,0,-side*34))
    eye=head+'/'+label+'Eye'
    xform(eye,(side*.36,.21,.47))
    for name,z,radius,depth,mat in [('Socket',.00,.354,.19,copper),('Bezel',.105,.319,.06,brass),('Iris',.15,.26,.05,amber),('Pupil',.19,.132,.03,black)]:
        drum(eye+'/'+name,(0,0,z),radius,depth,mat,'Z')
    egg(eye+'/Catchlight',(-.053,.060,.217),(.044,.044,.014),ivory)
    for i in range(8):
        a=i*math.tau/8
        egg(eye+'/Pin%d'%i,(.291*math.cos(a),.291*math.sin(a),.143),(.016,.016,.012),ivory)
beak=UsdGeom.Mesh.Define(stage,head+'/Beak')
beak.CreatePointsAttr([(-.15,.06,.52),(.15,.06,.52),(0,-.20,.55),(0,-.01,.84)])
beak.CreateFaceVertexCountsAttr([3]*4)
beak.CreateFaceVertexIndicesAttr([0,1,3,1,2,3,2,0,3,0,2,1])
beak.CreateSubdivisionSchemeAttr('none')
beak.CreateDoubleSidedAttr(True)
finish(beak,brass,(0,0,0),None,None)

# The little refractor pivots on a brass equatorial mount.
scope=base+'/Refractor'
xform(scope,(1.13,.63,.13))
for name,y,r,h,mat in [('Shoe',.09,.46,.18,wood),('Collar',.20,.34,.075,brass),('Column',.62,.14,.82,teal),('Neck',1.04,.24,.11,brass)]:
    drum(scope+'/'+name,(0,y,0),r,h,mat)
egg(scope+'/Bearing',(0,1.21,0),(.26,.26,.26),copper)
tube=scope+'/Tube'
joint=xform(tube,(0,1.35,0))
animate(joint.AddRotateZOp(),[(1,26),(23,26),(49,41),(67,35),(91,26),(97,26)])
for name,x,r,h,mat in [('Eyepiece',-.66,.12,.27,black),('Drawtube',-.47,.15,.35,brass),('Barrel',.04,.226,.80,teal),('BandA',-.28,.24,.055,brass),('BandB',.27,.24,.055,brass),('DewShield',.53,.284,.30,copper),('Lip',.69,.293,.045,brass),('Objective',.717,.25,.017,mint)]:
    drum(tube+'/'+name,(x,0,0),r,h,mat,'X')

# Both cameras sample a look-at transform throughout the shot. The moving key
# traces an opposing arc, shifting the highlights across the keeper's eye bezels.
def look_at(eye, target):
    return Gf.Matrix4d().SetLookAt(Gf.Vec3d(*eye),Gf.Vec3d(*target),Gf.Vec3d(0,1,0)).GetInverse()


xform('/World/Cameras',(0,0,0))
for name,focal in [('Portrait',42),('Instrument',54)]:
    cam=UsdGeom.Camera.Define(stage,'/World/Cameras/'+name)
    cam.CreateFocalLengthAttr(focal)
    cam.CreateHorizontalApertureAttr(36)
    cam.CreateVerticalApertureAttr(24)
    cam.CreateClippingRangeAttr((.05,150))
    samples=[]
    for frame in range(1,98,4):
        phase=(frame-1)*math.tau/96 if frame<97 else 0
        travel=(1-math.cos(phase))*.5
        if name=='Portrait':
            eye=(2.7-5.2*travel,3.9+.45*math.sin(phase),11.15-.38*travel)
            target=(-.05,2.05-.05*travel,0)
        else:
            eye=(4.2-travel,2.86+.30*travel,6.8-.85*travel)
            target=(.46-.32*travel,2.03,.20)
        samples.append((frame,look_at(eye,target)))
    animate(cam.AddTransformOp(),samples)


xform('/World/Lights',(0,0,0))
for name,pos,power,color,radius in [
    ('MovingMoon',(-3,6,4),430,(.57,.80,1),1.4),
    ('Lantern',(2,3,4),230,(1,.64,.35),1.15),
    ('Rim',(1,5,-2),600,(.40,.79,.97),1.0),
]:
    light=UsdLux.SphereLight.Define(stage,'/World/Lights/'+name)
    light.CreateIntensityAttr(power/34)
    light.CreateColorAttr(color)
    light.CreateRadiusAttr(radius)
    op=light.AddTranslateOp()
    op.Set(pos)
    if name=='MovingMoon':
        animate(op,[(1,pos),(25,(-2,5,4)),(49,(2,5,4)),(73,(-1,6,4)),(97,pos)])
    if name=='Lantern':
        animate(light.GetIntensityAttr(),[(frame, value/34) for frame, value in [(1,power),(25,160),(49,340),(73,265),(97,power)]])
assert stage.GetRootLayer().Export(str(OUTPUT))
OUTPUT.write_text(OUTPUT.read_text().rstrip() + '\n')

composed = Usd.Stage.Open(str(OUTPUT))
assert not composed.GetCompositionErrors()
animated = [attr for prim in composed.Traverse() for attr in prim.GetAttributes() if attr.GetNumTimeSamples()]
assert len(animated) == 6
for attr in animated:
    assert attr.Get(1) == attr.Get(97), attr.GetPath()
    assert attr.Get(1) != attr.Get(49), attr.GetPath()
