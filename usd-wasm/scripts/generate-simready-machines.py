"""Author the multi-axis machines and kinetic sculptures in the SimReady gallery."""
from math import cos, radians, sin, tau

from pxr import Gf, UsdGeom

from simready_rig import BRASS, BLUE, COPPER, CREAM, INK, RED, SILVER, STEEL, TEAL, Rig, vector

PORCELAIN = (.84, .82, .74)
MIDNIGHT = (.04, .083, .16)
LILAC = (.39, .24, .60)
MINT = (.28, .73, .55)
ORANGE = (.98, .40, .12)
COBALT = (.10, .25, .75)


def orrery():
    rig = Rig('geared-orrery', 'Orrery',
              'Turn the brass crank or pull on an orbit. One shaft drives all three planet arms, the Earth globe and its moon at different ratios.')
    rig.tube(rig.root, 'Case', (0, .04, 0), 1.53, .24, MIDNIGHT, 'Y')
    rig.tube(rig.root, 'Inset', (0, .166, 0), 1.44, .025, (.055, .13, .23), 'Y')
    for radius in (.51, .84, 1.19, 1.39):
        rig.wheel(rig.root, f'ScaleRing{round(radius*100)}', (0, .182, 0), radius, .008, BRASS,
                  axis='Y', bore=radius-.012)
    for i in range(24):
        angle = i*tau/24
        direction = vector((cos(angle), 0, sin(angle)))
        start, end = direction*(1.31 if i%6 == 0 else 1.36), direction*1.39
        rig.bar(rig.root, f'Tick{i}', start + (0,.195,0), end + (0,.195,0), .008, CREAM)
    rig.tube(rig.root, 'SunPost', (0, .54, 0), .088, .76, COPPER, 'Y')
    rig.sphere(rig.root, 'Sun', (0, .99, 0), .199, BRASS)
    rig.wheel(rig.root, 'SolarEquator', (0, .99, 0), .203, .018, ORANGE, axis='Y', bore=.183)

    crank = rig.body('Handwheel', (0, .275, 0))
    rig.wheel(crank, 'Ring', (0, 0, 0), .344, .09, COPPER, teeth=24, axis='Y', bore=.23)
    rig.bar(crank, 'CrankArm', (0, 0, 0), (.77, 0, -.77), .035, BRASS)
    rig.tube(crank, 'Handle', (.77, .08, -.77), .054, .16, CREAM, 'Y')
    rig.joint('Input', 'hinge', None, crank, rig.origins[crank], axis='Y')
    for name, radius, height, phase, ratio, color, size in [
        ('Mercury', .51, .48, 132, 2.45, COPPER, .060),
        ('Earth', .84, .63, 24, 1, BLUE, .108),
        ('Saturn', 1.19, .79, 212, .24, BRASS, .158),
    ]:
        angle = radians(phase)
        offset = vector((radius*cos(angle), 0, radius*sin(angle)))
        arm = rig.body(f'{name}Arm', (0, height, 0))
        globe = rig.body(name, rig.origins[arm] + offset + vector((0,.12,0)))
        rig.bar(arm, 'Arm', (0,0,0), offset, .019, BRASS)
        rig.bar(arm, 'Post', offset, offset + vector((0,.12,0)), .018, SILVER)
        rig.tube(arm, 'Bearing', (0,0,0), .145, .09, COPPER, 'Y')
        rig.sphere(globe, 'Globe', (0,0,0), size, color)
        rig.joint(f'{name}Orbit', 'hinge', None, arm, rig.origins[arm], axis='Y', mimic=('Input', ratio, 0))
        if name == 'Earth':
            rig.joint('EarthSpin', 'hinge', arm, globe, rig.origins[globe], axis='Y', mimic=('Input', 5, 0))
            for i, patch in enumerate([(.078,.050,.029), (.074,.013,.067), (-.061,-.036,-.074), (.016,.086,-.053)]):
                rig.sphere(globe, f'Land{i}', patch, .029, MINT)
            moon_arm = rig.body('MoonArm', rig.origins[globe])
            rig.bar(moon_arm, 'MoonArm', (0,-.045,0), (.25,-.045,0), .011, SILVER)
            rig.bar(moon_arm, 'MoonPost', (.25,-.045,0), (.25,.003,0), .010, SILVER)
            rig.sphere(moon_arm, 'Moon', (.25,.003,0), .042, CREAM)
            rig.joint('MoonOrbit', 'hinge', arm, moon_arm, rig.origins[globe], axis='Y', mimic=('EarthOrbit', 12, 0))
        else:
            rig.joint(f'{name}Mount', 'fixed', arm, globe, rig.origins[globe])
        if name == 'Saturn':
            rig.wheel(globe, 'Ring', (0,0,0), .258, .015, CREAM, axis='Y', bore=.181)
            rig.wheel(globe, 'InnerRing', (0,0,0), .218, .013, COPPER, axis='Y', bore=.185)
    rig.save()


def mobile():
    rig = Rig('bauhaus-mobile', 'BauhausMobile',
              'Turn the top bar, rotate either fork, or pull an individual hanging shape. Swivels and pendulums are independent branches.')
    rig.plinth((3.45,.14,1.58), (0,-.07,0), PORCELAIN)
    for i in range(7):
        rig.box(rig.root, f'BaseStripe{i}', (.71+i*.13,.004,.57), (.065,.008,.29), INK)
    for side, sign in [('Left', -1), ('Right', 1)]:
        rig.bar(rig.root, f'{side}Frame', (1.50*sign,.04,-.43), (1.50*sign,2.46,-.43), .038, MIDNIGHT)
        rig.box(rig.root, f'{side}Foot', (1.50*sign,.074,-.39), (.26,.13,.61), MIDNIGHT)
    rig.bar(rig.root, 'Header', (-1.5,2.46,-.43), (1.5,2.46,-.43), .044, MIDNIGHT)
    rig.bar(rig.root, 'CeilingBracket', (0,2.46,-.43), (0,2.46,0), .044, MIDNIGHT)
    rig.tube(rig.root, 'Bearing', (0,2.39,0), .084, .15, BRASS, 'Y')
    top = rig.body('TopBar', (0,2.31,0))
    rig.bar(top, 'Crossbar', (-.95,0,0), (.95,0,0), .028, INK)
    rig.tube(top, 'RedGrip', (0,0,0), .121, .061, RED, 'Y')
    rig.joint('Swivel', 'hinge', None, top, rig.origins[top], axis='Y')
    for side, sign in [('Left', -1), ('Right', 1)]:
        fork = rig.body(f'{side}Fork', (.82*sign,1.91,.00))
        rig.bar(top, f'{side}Hanger', (.82*sign,0,0), (.82*sign,-.40,0), .013, SILVER)
        rig.bar(fork, 'BalanceBar', (-.41,0,-.30*sign), (.41,0,.30*sign), .018, INK)
        rig.sphere(fork, 'BalanceHub', (0,0,0), .055, BRASS)
        rig.joint(f'{side}Swivel', 'hinge', top, fork, rig.origins[fork], axis='Y', limits=(-150,150))
        for index, end in enumerate((-1,1)):
            name = f'{side}Pendant{index+1}'
            position = rig.origins[fork] + vector((end*.37, 0, end*.27*sign))
            pendant = rig.body(name, position)
            drop = (.62, .39, .46, .74)[index+(2 if sign > 0 else 0)]
            rig.bar(pendant, 'Wire', (0,0,0), (0,-drop,0), .009, INK)
            if name == 'LeftPendant1':
                rig.tube(pendant, 'RedDisc', (0,-drop,0), .23, .052, RED)
                rig.tube(pendant, 'DiscInlay', (0,-drop,.029), .067, .009, PORCELAIN)
            elif name == 'LeftPendant2':
                rig.box(pendant, 'BlueDiamond', (0,-drop,0), (.26,.26,.061), COBALT, angle=45)
                rig.tube(pendant, 'Pin', (0,-drop,.04), .032, .027, CREAM)
            elif name == 'RightPendant1':
                rig.wheel(pendant, 'YellowRing', (0,-drop,0), .21, .051, BRASS, bore=.129)
                rig.sphere(pendant, 'Bead', (0,-drop+.1,0), .049, COPPER)
            else:
                rig.sphere(pendant, 'BlackBall', (0,-drop,0), .150, MIDNIGHT)
                rig.wheel(pendant, 'Equator', (0,-drop,0), .156, .030, SILVER, axis='Y', bore=.14)
            rig.joint(f'{name}Swing', 'ball' if index == 0 else 'hinge',
                      fork, pendant, position, axis='Y' if index == 0 else 'Z',
                      limits=(42,42) if index == 0 else (-58,58))
    rig.save()


def cnc():
    rig = Rig('six-axis-cnc', 'CNC',
              'Position the tool with three linear axes and a tilting and swivelling head. A separate rotary table turns the workpiece.')
    rig.plinth((2.94,.27,2.16), (0,-.135,0), (.15,.19,.22))
    rig.box(rig.root, 'Worktray', (0,.035,.16), (2.60,.07,1.77), STEEL)
    for i in range(8):
        rig.box(rig.root, f'TrayGroove{i}', (-1.10+i*.30,.074,.11), (.035,.012,1.49), INK)
    for side, sign in [('Left', -1), ('Right', 1)]:
        rig.box(rig.root, f'{side}TrackCover', (sign*1.17,.23,0), (.24,.37,1.97), MIDNIGHT)
        rig.bar(rig.root, f'{side}ZRail', (sign*1.17,.432,-.93), (sign*1.17,.432,.93), .030, SILVER)
    bridge = rig.body('Bridge', (0,1.40,-.18))
    for side, sign in [('Left', -1), ('Right', 1)]:
        rig.box(bridge, f'{side}Upright', (sign*1.17,-.44,0), (.21,1.08,.40), TEAL)
        rig.box(bridge, f'{side}GuideShoe', (sign*1.17,-.96,0), (.29,.16,.53), INK)
    rig.box(bridge, 'Crossmember', (0,.04,0), (2.53,.39,.39), TEAL)
    for height in [-.09,.17]:
        rig.bar(bridge, f'XRail{height > 0}', (-1.02,height,.22), (1.02,height,.22), .030, SILVER)
    rig.joint('BridgeTravel', 'slide', None, bridge, rig.origins[bridge], axis='Z', limits=(-.45,.62))

    carriage = rig.body('Carriage', (-.18,1.42,.09))
    rig.box(carriage, 'XGuideShoe', (0,0,0), (.43,.40,.19), STEEL)
    for x in [-.134,.134]:
        rig.bar(carriage, f'ZColumn{x > 0}', (x,-.60,.11), (x,.24,.11), .028, SILVER)
    rig.joint('CrossTravel', 'slide', bridge, carriage, rig.origins[carriage], axis='X', limits=(-.66,.91))
    ram = rig.body('Ram', (-.18,1.13,.27))
    rig.box(ram, 'RamHousing', (0,.07,0), (.36,.29,.26), INK)
    rig.tube(ram, 'SwivelBearing', (0,-.10,.016), .148,.090, SILVER, 'Y')
    rig.joint('RamTravel', 'slide', carriage, ram, rig.origins[ram], axis='Y', limits=(-.24,.26))

    head = rig.body('HeadSwivel', (-.18,.99,.286))
    rig.tube(head, 'Swivel', (0,0,0), .139,.095, ORANGE, 'Y')
    for x in [-.121,.121]:
        rig.bar(head, f'Fork{x > 0}', (x,.0,0), (x,-.17,0), .037, ORANGE)
        rig.tube(head, f'TiltBearing{x > 0}', (x,-.17,0), .075,.060, STEEL, 'X')
    rig.joint('HeadYaw', 'hinge', ram, head, rig.origins[head], axis='Y', limits=(-115,115))
    spindle = rig.body('Spindle', (-.18,.82,.286))
    rig.tube(spindle, 'Motor', (0,-.066,0), .093,.232, MIDNIGHT, 'Y')
    rig.tube(spindle, 'Chuck', (0,-.211,0), .066,.074, SILVER, 'Y')
    rig.tube(spindle, 'Cutter', (0,-.295,0), .023,.132, BRASS, 'Y')
    for i in range(5):
        phase = i*tau/5
        rig.bar(spindle, f'Flute{i}', (cos(phase)*.021,-.245,sin(phase)*.021),
                (cos(phase+.73)*.021,-.346,sin(phase+.73)*.021), .005, STEEL)
    rig.joint('HeadTilt', 'hinge', head, spindle, rig.origins[spindle], axis='X', limits=(-63,63))

    table = rig.body('RotaryTable', (.42,.235,.45))
    rig.tube(rig.root, 'TableBearing', (.42,.141,.45), .506,.13, STEEL, 'Y')
    rig.wheel(table, 'Collet', (0,0,0), .479,.11, COPPER, teeth=30, axis='Y', bore=.28)
    rig.tube(table, 'Face', (0,.022,0), .389,.079, SILVER, 'Y')
    rig.tube(table, 'Billet', (0,.123,0), .185,.168, TEAL, 'Y')
    for i in range(4):
        angle = i*tau/4
        rig.tube(table, f'Clamp{i}', (.273*cos(angle),.081,.273*sin(angle)), .045,.055, MIDNIGHT, 'Y')
    rig.joint('TableIndex', 'hinge', None, table, rig.origins[table], axis='Y')
    rig.save()


def printed_vase(rig, bed):
    """Build the inner and outer walls with an open, joined lip."""
    rings, segments, height = 40, 48, .30
    points = []
    for wall in [0,1]:
        for ring in range(rings+1):
            t = ring/rings
            y = .112 + height*t
            radius = .084 + .058*sin(.95*tau*t/2) - wall*.014
            for i in range(segments):
                angle = i*tau/segments
                r = radius*(1 + .15*cos(6*angle-4*t)) + .0013*(ring%2)
                points.append(Gf.Vec3f(r*cos(angle), y, r*sin(angle)))
    faces = []
    inner_start = segments*(rings+1)
    for offset, flip in [(0,False),(inner_start,True)]:
        for ring in range(rings):
            for i in range(segments):
                a, b = offset+ring*segments+i, offset+ring*segments+(i+1)%segments
                face = [a,a+segments,b+segments,b]
                faces.append(face[::-1] if flip else face)
    for ring in [0,rings]:
        for i in range(segments):
            a, b = ring*segments+i, ring*segments+(i+1)%segments
            face = [a,b,b+inner_start,a+inner_start]
            faces.append(face[::-1] if ring == rings else face)
    mesh = UsdGeom.Mesh.Define(rig.stage, bed+'/PrintedVase')
    mesh.CreatePointsAttr(points)
    mesh.CreateFaceVertexCountsAttr([4]*len(faces))
    mesh.CreateFaceVertexIndicesAttr([index for face in faces for index in face])
    mesh.CreateSubdivisionSchemeAttr('none')
    mesh.CreateExtentAttr(UsdGeom.PointBased.ComputeExtent(points))
    mint_glaze = [MINT if (ring//4)%2 == 0 else (.21,.62,.48) for ring in range(rings) for _ in range(segments)]
    mesh.CreateDisplayColorPrimvar(UsdGeom.Tokens.uniform).Set(mint_glaze + mint_glaze + [TEAL]*(segments*2))
    rig.tube(bed, 'VaseBottom', (0,.119,0), .073,.016,MINT,'Y')


def printer():
    rig = Rig('three-axis-printer', 'Printer',
              'Drag the print head across its gantry, move the bed vertically, or turn the paired feed wheels. The vase stays with the bed.')
    rig.plinth((1.85,.22,1.82), (0,-.11,0), LILAC)
    rig.box(rig.root, 'FrontBezel', (0,-.05,.908), (1.35,.12,.021), MIDNIGHT)
    rig.box(rig.root, 'Display', (-.43,-.04,.925), (.36,.075,.016), BLUE)
    for dx, dz in [(-.75,-.70),(.75,-.70),(-.75,.70),(.75,.70)]:
        side = ('L' if dx < 0 else 'R') + ('Back' if dz < 0 else 'Front')
        rig.box(rig.root, side+'Column', (dx,.76,dz), (.10,1.52,.10), LILAC)
        rig.tube(rig.root, side+'Cap', (dx,1.53,dz), .079,.04, INK, 'Y')
    for sign in (-1,1):
        rig.box(rig.root, f'TopSide{sign > 0}', (sign*.75,1.48,0), (.10,.13,1.46), LILAC)
        rig.box(rig.root, f'TopCross{sign > 0}', (0,1.48,sign*.70), (1.55,.13,.087), LILAC)
        rig.bar(rig.root, f'YRail{sign > 0}', (sign*.68,1.37,-.63), (sign*.68,1.37,.63), .025, SILVER)
        rig.bar(rig.root, f'LeadScrew{sign > 0}', (sign*.59,.15,-.55), (sign*.59,1.25,-.55), .031, STEEL)
    gantry = rig.body('Gantry', (0,1.26,-.16))
    rig.box(gantry, 'Crossmember', (0,.06,0), (1.43,.14,.12), MIDNIGHT)
    rig.bar(gantry, 'XRail', (-.64,0,.073), (.64,0,.073), .026, SILVER)
    for sign in (-1,1):
        rig.box(gantry, f'RailCar{sign > 0}', (sign*.67,.11,0), (.13,.13,.21), ORANGE)
    rig.joint('GantryY', 'slide', None, gantry, rig.origins[gantry], axis='Z', limits=(-.32,.68))
    carriage = rig.body('PrintHead', (.13,1.23,-.047))
    rig.box(carriage, 'Shroud', (0,-.068,0), (.28,.25,.25), ORANGE)
    rig.wheel(carriage, 'FanGrille', (0,-.065,.13), .085,.017, MIDNIGHT, bore=.057)
    for i in range(4):
        angle = tau*i/4
        rig.bar(carriage, f'GrilleSpoke{i}', (0,-.065,.142),
                (.068*cos(angle),-.065+.068*sin(angle),.142), .008, SILVER)
    rig.tube(carriage, 'HeatBlock', (0,-.214,0), .052,.043, SILVER, 'Y')
    rig.tube(carriage, 'Nozzle', (0,-.250,0), .026,.031, BRASS, 'Y')
    rig.joint('HeadX', 'slide', gantry, carriage, rig.origins[carriage], axis='X', limits=(-.69,.43))
    for label, x, color in [('Feed',.051,BRASS),('Idler',-.051,SILVER)]:
        roller = rig.body(label, rig.origins[carriage]+vector((x,.115,.138)))
        rig.wheel(roller, 'Roller', (0,0,0), .047,.044,color,teeth=12,bore=.016)
        rig.tube(roller, 'Index', (0,.029,.026), .012,.013, INK)
        rig.joint(label+'Turn', 'hinge', carriage, roller, rig.origins[roller],
                  mimic=('FeedTurn',-1,0) if label == 'Idler' else None)

    bed = rig.body('Bed', (0,.44,.03))
    rig.box(bed,'BedPlate', (0,.064,0), (1.16,.088,1.21), MIDNIGHT)
    rig.box(bed,'BuildSurface', (0,.111,0), (1.09,.010,1.12), STEEL)
    for sign in (-1,1):
        rig.box(bed,f'BedArm{sign > 0}', (sign*.56,-.014,-.31), (.18,.08,.51), SILVER)
        rig.tube(bed,f'ScrewNut{sign > 0}', (sign*.59,-.014,-.58), .065,.12, BRASS,'Y')
    printed_vase(rig, bed)
    rig.joint('BedZ', 'slide', None, bed, rig.origins[bed], axis='Y', limits=(-.28,.22))
    rig.save()


def crane():
    rig = Rig('harbor-crane', 'HarborCrane',
              'Drag the container to slew the crane, move the trolley, or raise the spreader. Two nested sleeves show the telescoping hoist travel.')
    rig.plinth((4.7,.21,2.62), (.36,-.105,0), (.14,.21,.23))
    rig.box(rig.root, 'Water', (.35,.013,-.67), (4.62,.026,1.25), (.08,.33,.41))
    rig.box(rig.root, 'Quay', (.35,.035,.43), (4.62,.070,1.62), (.34,.40,.40))
    for i in range(20):
        rig.box(rig.root, f'QuayStripe{i}', (-1.84+i*.223,.074,-.30), (.122,.009,.12), BRASS)
    for x in [-1.25,.78,1.84]:
        rig.tube(rig.root, f'Bollard{x}'.replace('.','_').replace('-','N'), (x,.14,-.24), .045,.14, INK, 'Y')
    mast_x = -.79
    rig.box(rig.root, 'Foundation', (mast_x,.16,.04), (.76,.20,.64), MIDNIGHT)
    for x in [-.185,.185]:
        for z in [-.148,.148]:
            rig.bar(rig.root, f'MastRail{x > 0}{z > 0}', (mast_x+x,.25,z), (mast_x+x,2.67,z), .034, ORANGE)
    for i in range(6):
        low, high = .28+i*.385, .28+(i+1)*.385
        for sign in [-1,1]:
            z = sign*.148
            rig.bar(rig.root, f'MastCross{i}_{sign > 0}', (mast_x-.185,low,z), (mast_x+.185,low,z), .024, ORANGE)
            rig.bar(rig.root, f'MastBrace{i}_{sign > 0}', (mast_x+sign*.185,low,z), (mast_x-sign*.185,high,z), .025, ORANGE)
    rig.tube(rig.root, 'SlewBearing', (mast_x,2.62,0), .29,.145,SILVER,'Y')

    boom = rig.body('Boom', (mast_x,2.73,0))
    rig.box(boom, 'Cab', (-.17,-.08,.30), (.43,.32,.28), CREAM)
    rig.box(boom, 'CabGlazing', (-.17,-.03,.447), (.34,.17,.020), (.12,.44,.59))
    rig.box(boom, 'Ballast', (-.75,-.05,0), (.48,.40,.48), STEEL)
    for sign in [-1,1]:
        z = sign*.174
        rig.bar(boom, f'UpperGirder{sign > 0}', (-1.0,.19,z), (2.63,.19,z), .037, ORANGE)
        rig.bar(boom, f'TrolleyRail{sign > 0}', (-.20,-.06,z), (2.63,-.06,z), .032, ORANGE)
        for i in range(8):
            x = -.19+i*.35
            rig.bar(boom, f'JibBrace{i}_{sign > 0}', (x,-.06,z), (x+.35,.19,z), .024, BRASS)
    rig.bar(boom, 'EndTie', (2.60,.18,-.173), (2.60,.18,.173), .031, ORANGE)
    rig.box(boom, 'EndPlate', (2.63,.07,0), (.12,.29,.42), MIDNIGHT)
    rig.joint('Slew', 'hinge', None, boom, rig.origins[boom], axis='Y', limits=(-150,150))
    cart = rig.body('Trolley', (mast_x+1.39,2.58,0))
    rig.box(cart, 'Carrier', (0,.006,0), (.33,.17,.40), MIDNIGHT)
    for z in [-.195,.195]:
        rig.tube(cart, f'RailWheel{z > 0}', (0,.087,z), .062,.074, SILVER)
    rig.bar(cart, 'OuterSleeve', (0,.0,0), (0,-.94,0), .047, STEEL)
    rig.joint('TrolleyTravel', 'slide', boom, cart, rig.origins[cart], axis='X', limits=(-.91,1.00))

    sleeve = rig.body('MidSleeve', (mast_x+1.39,2.24,0))
    rig.bar(sleeve, 'MiddleRod', (0,.10,0), (0,-.75,0), .036, BLUE)
    rig.joint('Hoist', 'slide', cart, sleeve, rig.origins[sleeve], axis='Y', limits=(-.66,.28))
    hook = rig.body('Spreader', (mast_x+1.39,1.73,0))
    rig.bar(hook, 'InnerRod', (0,.60,0), (0,-.008,0), .022, SILVER)
    rig.box(hook, 'Spreader', (0,-.045,0), (.83,.094,.391), BRASS)
    for i in [-1,1]:
        rig.box(hook, f'Lock{i > 0}', (i*.39,-.08,0), (.082,.061,.36), INK)
    rig.joint('InnerTravel', 'slide', sleeve, hook, rig.origins[hook], axis='Y',
              limits=(-.495,.21), mimic=('Hoist',.75,0))

    load = rig.body('Cargo', (mast_x+1.39,1.45,0))
    rig.box(load, 'Container', (0,0,0), (.84,.38,.42), TEAL)
    for i in range(12):
        rig.box(load, f'Corrugation{i}', (-.37+i*.067,0,.217), (.029,.31,.021), (.21,.66,.68))
    for x in [-.39,.39]:
        rig.box(load, f'CornerPosts{x > 0}', (x,0,.207), (.068,.40,.056), MIDNIGHT)
    rig.joint('CargoLock', 'fixed', hook, load, rig.origins[load])
    rig.save()


def iris():
    rig = Rig('geared-iris', 'Iris',
              'Turn the outer ring to open and close six overlapping blades. Moving any blade drives the same ring and the other blades.')
    center = vector((0,1.00,0))
    rig.plinth((2.25,.17,.89), color=(.21,.12,.19))
    for sign in (-1,1):
        x = sign*.71
        rig.bar(rig.root, f'Stand{sign > 0}', (x,0,0), (x,.51,0), .068, COPPER)
    rig.wheel(rig.root, 'Housing', center, .91,.22, MIDNIGHT, bore=.696)
    rig.wheel(rig.root, 'Face', center+vector((0,0,.131)), .899,.06, COPPER, bore=.691)
    rig.wheel(rig.root, 'BezelTrim', center+vector((0,0,.17)), .840,.017, BRASS, bore=.82)

    ring = rig.body('Ring', center)
    rig.wheel(ring, 'DriveRing', (0,0,.169), .93,.064, TEAL, teeth=32, bore=.838)
    rig.bar(ring, 'Lever', (.65,.64,.19), (.90,.86,.19), .040, TEAL)
    rig.tube(ring, 'Grip', (.90,.86,.24), .084,.159, CREAM)
    rig.joint('ApertureDrive', 'hinge', None, ring, center)

    for index in range(6):
        phase = index*tau/6
        hinge = vector((.715*cos(phase), .715*sin(phase), .024+index*.014))
        blade = rig.body(f'Blade{index+1}', center+hinge)
        samples = 14
        outline = [(radius*cos(angle), radius*sin(angle))
                   for radius, steps in [(.369, range(samples+1)), (.843, range(samples,-1,-1))]
                   for step in steps for angle in [phase+radians(-68+78*step/samples)]]
        points = [Gf.Vec3f(x-hinge[0], y-hinge[1], z) for z in [-.005,.005] for x,y in outline]
        n = len(outline)
        faces = []
        for i in range(samples):
            front = [i,n-1-i,n-2-i,i+1]
            faces.extend([[point+n for point in front], front[::-1]])
        for i in range(n):
            j = (i+1)%n
            faces.append([j,i,i+n,j+n])
        plate = rig.place(UsdGeom.Mesh.Define(rig.stage, blade+'/Leaf'), (0,0,0),
                          BRASS if index % 2 == 0 else COPPER)
        plate.CreatePointsAttr(points)
        plate.CreateFaceVertexCountsAttr([len(face) for face in faces])
        plate.CreateFaceVertexIndicesAttr([point for face in faces for point in face])
        plate.CreateSubdivisionSchemeAttr('none')
        plate.CreateExtentAttr(UsdGeom.PointBased.ComputeExtent(points))
        rig.tube(blade, 'PivotCap', (0,0,.017), .038,.021, SILVER)
        rig.joint(f'Leaf{index+1}', 'hinge', None, blade, rig.origins[blade],
                  limits=(-32,12), mimic=('ApertureDrive',-.8,0))
    rig.save()


if __name__ == '__main__':
    for build in (orrery, mobile, cnc, printer, crane, iris):
        build()
