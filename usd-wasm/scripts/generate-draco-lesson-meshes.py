"""Encode the gridded nozzle in the two USD Draco lessons."""
from math import cos, sin, tau
from pathlib import Path
from pxr import Sdf, Usd, UsdDraco, UsdGeom

directory = Path(__file__).resolve().parents[1] / 'tests/fixtures/coverage/draco-lessons'
stage = Usd.Stage.CreateInMemory()
mesh = UsdGeom.Mesh.Define(stage, '/Nozzle')
segments = 24
profile = [(0.0, .56), (.12, .56), (.34, .42), (.61, .35), (.89, .35),
           (1.12, .42), (1.47, .55), (1.49, .62), (1.55, .62), (1.58, .54),
           (1.58, .45), (1.41, .42)]
mesh.CreatePointsAttr([
    (radius * cos(tau * i / segments), y, radius * sin(tau * i / segments))
    for y, radius in profile for i in range(segments)
])
faces, uv = [], []
for row in range(len(profile) - 1):
    for i in range(segments):
        j = (i + 1) % segments
        faces.extend([row * segments + i, (row + 1) * segments + i,
                      (row + 1) * segments + j, row * segments + j])
        v, w = row / (len(profile) - 1), (row + 1) / (len(profile) - 1)
        uv.extend([(i / segments, v), (i / segments, w),
                   ((i + 1) / segments, w), ((i + 1) / segments, v)])
mesh.CreateFaceVertexCountsAttr([4] * (len(faces) // 4))
mesh.CreateFaceVertexIndicesAttr(faces)
mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
st = UsdGeom.PrimvarsAPI(mesh).CreatePrimvar(
    'st', Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.faceVarying)
values = {value: i for i, value in enumerate(dict.fromkeys(uv))}
st.Set(list(values))
st.SetIndices([values[value] for value in uv])

for name, bits in [('nozzle-precise', 14), ('nozzle-coarse', 5)]:
    path = directory / (name + '.drc')
    if not UsdDraco._WriteDraco(mesh, str(path), bits, 12, 10, 7, 1, 0, 0):
        raise RuntimeError(f'Draco encoding failed for {path.name}')
    decoded_stage = Usd.Stage.Open(str(path))
    decoded = UsdGeom.Mesh(decoded_stage.GetDefaultPrim())
    assert decoded.GetFaceVertexCountsAttr().Get() == mesh.GetFaceVertexCountsAttr().Get()
    assert len(UsdGeom.PrimvarsAPI(decoded).GetPrimvar('st').ComputeFlattened()) == len(uv)
