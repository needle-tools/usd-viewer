import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  AnimationClip, Bone, BoxGeometry, BufferGeometry, CylinderGeometry, DirectionalLight,
  Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, PointLight,
  NumberKeyframeTrack, Quaternion, QuaternionKeyframeTrack, Scene, Skeleton, SkinnedMesh, SphereGeometry,
  SpotLight, TorusGeometry, Uint16BufferAttribute, Vector3, VectorKeyframeTrack,
} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
  async readAsDataURL(blob) {
    const bytes = Buffer.from(await blob.arrayBuffer());
    this.result = `data:${blob.type};base64,${bytes.toString('base64')}`;
    this.onloadend();
  }
};

const output = fileURLToPath(new URL('../tests/fixtures/coverage/gltf-features/', import.meta.url));
const exporter = new GLTFExporter();
// The sleeve uses glTF's default material and gets its color from COLOR_0.
exporter.register(() => ({
  writeMesh(mesh, definition) {
    if (!mesh.isSkinnedMesh) return;
    for (const primitive of definition.primitives) delete primitive.material;
  },
}));
const paint = (color, roughness = .42) => new MeshStandardMaterial({color, roughness});
const graphite = paint(0x293744);
const ivory = paint(0xe4dbba);
const aqua = paint(0x22b4b1);
const mango = paint(0xf6a744);

function part(parent, name, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function camera(parent, name, eye, target, fov = 34) {
  const view = new PerspectiveCamera(fov, 4 / 3, .05, 100);
  view.name = name;
  view.position.set(...eye);
  view.lookAt(...target);
  parent.add(view);
}

function keyLight(scene) {
  const light = new DirectionalLight(0xfff1de, 2.4);
  light.name = 'Daylight';
  light.position.set(-3, 5, 4);
  light.target.position.z = -1;
  light.add(light.target);
  light.lookAt(0, .4, 0);
  scene.add(light);
}

const times = [0, .75, 1.5, 2.25, 3];
const zAxis = new Vector3(0, 0, 1);
const yAxis = new Vector3(0, 1, 0);
function rotation(node, axis, degrees) {
  const q = new Quaternion();
  return new QuaternionKeyframeTrack(node + '.quaternion', times,
    degrees.flatMap(angle => q.setFromAxisAngle(axis, angle * Math.PI / 180).toArray()));
}
async function glb(name, scene, animations = []) {
  const bytes = await exporter.parseAsync(scene, {binary:true, animations});
  writeFileSync(join(output, name + '.glb'), new Uint8Array(bytes));
}

const lanterns = new Scene();
part(lanterns, 'Floor', new BoxGeometry(5.1, .14, 2.7), graphite, 0, -.07, 0);
for (const [name, x] of [['Sun', -1.55], ['Bulb', 0], ['Beam', 1.55]]) {
  part(lanterns, name + 'Platform', new CylinderGeometry(.62, .67, .18, 32), ivory, x, .09, 0);
  part(lanterns, name + 'Orb', new SphereGeometry(.36, 32, 20), ivory, x, .55, 0);
  part(lanterns, name + 'Rail', new BoxGeometry(.12, 1.75, .12), graphite, x, .87, -.67);
  part(lanterns, name + 'Shade', new CylinderGeometry(.17, .27, .16, 20), graphite, x, 1.75, -.3);
}
keyLight(lanterns);
const bulb = new PointLight(0x69edff, 16, 5);
bulb.name = 'CyanPoint';
bulb.position.set(-.42, 1.42, .6);
lanterns.add(bulb);
const beam = new SpotLight(0xff8758, 35, 5, .37, .34);
beam.name = 'CoralSpot';
beam.position.set(1.55, 1.77, .35);
beam.target.position.z = -1;
beam.add(beam.target);
beam.lookAt(1.55, .28, 0);
lanterns.add(beam);
camera(lanterns, 'LightBench', [2.4, 2.9, 6.4], [0, .65, 0]);
await glb('light-bench', lanterns);

const turntable = new Scene();
part(turntable, 'Base', new CylinderGeometry(1.4, 1.48, .18, 48), graphite, 0, .09, 0);
part(turntable, 'Ring', new TorusGeometry(1.16, .025, 10, 64), ivory, 0, .185).rotation.x = -Math.PI / 2;
const axle = new Group();
axle.name = 'Axle';
axle.position.y = .34;
turntable.add(axle);
part(axle, 'SweepArm', new BoxGeometry(1.9, .12, .15), aqua, .1);
part(axle, 'Hub', new CylinderGeometry(.23, .23, .23, 24), ivory);
part(axle, 'EndCap', new SphereGeometry(.13, 16, 12), mango, -.84);
const lift = new Group();
lift.name = 'Lift';
lift.position.x = 1;
axle.add(lift);
part(lift, 'Beacon', new CylinderGeometry(.17, .24, .30, 20), mango);
camera(turntable, 'Overview', [2.7, 2.45, 3.65], [0, .35, 0]);
camera(turntable, 'Side', [0, 1.25, 4.65], [0, .45, 0], 38);
keyLight(turntable);
const sweep = new AnimationClip('Sweep', 3, [
  rotation('Axle', yAxis, [0, 90, 180, 270, 360]),
  new VectorKeyframeTrack('Lift.position', times, [1,0,0, 1,.5,0, 1,0,0, 1,.5,0, 1,0,0]),
]);
const document = await exporter.parseAsync(turntable, {animations:[sweep]});
const [buffer] = document.buffers;
writeFileSync(join(output, 'turntable.bin'), Buffer.from(buffer.uri.split(',')[1], 'base64'));
buffer.uri = 'turntable.bin';
writeFileSync(join(output, 'turntable.gltf'), JSON.stringify(document, null, 2) + '\n');

const flex = new Scene();
part(flex, 'Pedestal', new CylinderGeometry(.55, .65, .21, 28), graphite, -1.4, .105, 0);
part(flex, 'Socket', new CylinderGeometry(.22, .29, .39, 24), ivory, -1.4, .4, 0);
const rings = 29, sides = 12;
const points = [], indices = [], joints = [], weights = [], colors = [], uv = [];
for (let ring = 0; ring < rings; ring++) {
  const along = ring / (rings - 1);
  const x = along * 2.8 - 1.4;
  const radius = .22 * (1 - along * .48);
  const blend = Math.min(1, Math.max(0, (along - .23) / .54));
  const color = ring % 7 < 2 ? [.95,.48,.055] : [.04,.64,.59];
  for (let side = 0; side <= sides; side++) {
    const around = side / sides, angle = around * Math.PI * 2;
    points.push(x, .79 + radius * Math.cos(angle), radius * Math.sin(angle));
    if (blend === 1) {
      joints.push(1, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    } else {
      joints.push(0, blend > 0 ? 1 : 0, 0, 0);
      weights.push(1 - blend, blend, 0, 0);
    }
    colors.push(...color);
    uv.push(along, around);
    if (ring < rings - 1 && side < sides) {
      const index = ring * (sides + 1) + side;
      indices.push(index, index + 1, index + sides + 1, index + 1, index + sides + 2, index + sides + 1);
    }
  }
}
const tube = new BufferGeometry();
tube.setAttribute('position', new Float32BufferAttribute(points, 3));
tube.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
tube.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
tube.setAttribute('color', new Float32BufferAttribute(colors, 3));
tube.setAttribute('uv', new Float32BufferAttribute(uv, 2));
tube.setIndex(indices);
tube.computeVertexNormals();
const base = new Bone();
base.name = 'BaseJoint';
base.position.set(-1.4, .79, 0);
const elbow = new Bone();
elbow.name = 'ElbowJoint';
elbow.position.x = 1.4;
base.add(elbow);
const arm = new SkinnedMesh(tube, new MeshStandardMaterial({vertexColors:true, roughness:.39}));
arm.name = 'FlexArm';
arm.add(base);
flex.add(arm);
flex.updateMatrixWorld(true);
arm.bind(new Skeleton([base, elbow]));
camera(flex, 'FlexView', [1.2, 2.1, 7], [.05, 1.4, 0], 36);
keyLight(flex);
const bend = new AnimationClip('Bend', 3, [
  rotation('BaseJoint', zAxis, [0, 20, 32, 12, 0]),
  rotation('ElbowJoint', zAxis, [0, 45, 67, -34, 0]),
]);
await glb('flex-arm', flex, [bend]);
execFileSync('gltf-transform', ['draco', join(output, 'flex-arm.glb'), join(output, 'flex-arm-draco.glb')], {stdio:'inherit'});

const lantern = new Scene();
part(lantern, 'Track', new BoxGeometry(3.2, .14, 1.65), graphite, 0, -.07, 0);
part(lantern, 'Rail', new BoxGeometry(2.7, .07, .17), ivory, 0, .04, 0);
const sphere = new SphereGeometry(.45, 28, 16);
const folded = sphere.attributes.position.clone();
for (let vertex = 0; vertex < folded.count; vertex++) {
  folded.setXYZ(vertex, folded.getX(vertex) * 1.55, folded.getY(vertex) * .32, folded.getZ(vertex) * 1.15);
}
sphere.morphAttributes.position = [folded];
const globe = part(lantern, 'Globe', sphere, paint(0xe16e7a), -.65, .60);
const travel = new AnimationClip('FoldAndTravel', 3, [
  new NumberKeyframeTrack('Globe.morphTargetInfluences[0]', [0,1.5,3], [0,1,0]),
  new VectorKeyframeTrack('Globe.position', [0,1.5,3], [-.65,.60,0, .65,.60,0, -.65,.60,0]),
]);
camera(lantern, 'GlobeView', [1.1, 1.9, 5.2], [0, .46, 0]);
keyLight(lantern);
await glb('morph-lantern', lantern, [travel]);
