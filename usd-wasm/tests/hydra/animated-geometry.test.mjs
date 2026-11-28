import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group, Matrix4} from 'three';
import {ThreeRenderDelegateInterface} from '../../src/hydra/ThreeJsRenderDelegate.js';

test('deforming mesh keeps static attributes while wire overlays follow the new surface', () => {
  const delegate = new ThreeRenderDelegateInterface({usdRoot:new Group()});
  const mesh = delegate.createRPrim('mesh','/Deforming');
  mesh.updatePoints([0,0,0,1,0,0,1,1,0,0,1,0]);
  mesh.updateIndices([0,1,2,0,2,3]);
  mesh.updatePrimvar('st',[0,0,1,0,1,1,0,1],2,'vertex');
  mesh.updatePrimvar('displayColor',[1,0,0,0,1,0,0,0,1,1,1,0],3,'vertex');
  mesh.updatePrimvar('custom',[1,2,3,4],1,'vertex');
  mesh.setHydraReprStyle('wireOnSurface');
  const uv=mesh._geometry.getAttribute('uv'), color=mesh._geometry.getAttribute('color'), custom=mesh._geometry.getAttribute('primvars:custom');
  const wire=mesh._wireObject.geometry; let released=false;
  wire.addEventListener('dispose',()=>{released=true;});
  mesh.updatePoints([0,0,0,1,0,1,1,1,1,0,1,0]);
  mesh.updateIndices(new Uint32Array([0,1,2,0,2,3]));
  assert.equal(mesh._geometry.getAttribute('uv'),uv);
  assert.equal(mesh._geometry.getAttribute('color'),color);
  assert.equal(mesh._geometry.getAttribute('primvars:custom'),custom);
  assert.ok(mesh._geometry.getAttribute('position').array.some((v,i)=>i%3===2 && v===1));
  assert.ok(mesh._wireObject.geometry.getAttribute('position').array.some((v,i)=>i%3===2 && v===1));
  assert.equal(released,true);
  // A genuine topology change must remap those attributes.
  let releasedUV;
  mesh._geometry.addEventListener('dispose', () => { releasedUV = mesh._geometry.getAttribute('uv'); });
  mesh.updateIndices([0,2,3]);
  assert.equal(releasedUV, uv);
  assert.notEqual(mesh._geometry.getAttribute('uv'),uv);
  assert.equal(mesh._geometry.getAttribute('uv').count,3);
  delegate.dispose();
});

test('animating normals uploads new values without invalidating the material', () => {
  const delegate = new ThreeRenderDelegateInterface({usdRoot: new Group()});
  const mesh = delegate.createRPrim('mesh', '/Deforming');
  mesh.updatePoints([0, 0, 0, 1, 0, 0, 1, 1, 0]);
  mesh.updateIndices([0, 1, 2]);
  mesh.updateNormals([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const normal = mesh._geometry.getAttribute('normal');
  const material = mesh._mesh.material;
  const version = material.version;

  mesh.updateNormals([0, 1, 0, 0, 1, 0, 0, 1, 0]);
  assert.equal(mesh._geometry.getAttribute('normal'), normal);
  assert.deepEqual([...normal.array], [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  assert.equal(material.version, version);

  mesh.updateNormals([0, 0, 1]);
  assert.equal(mesh._geometry.getAttribute('normal'), undefined);
  assert.ok(material.version > version);
  delegate.dispose();
});

test('a corrected face-varying UV sample makes the mesh drawable on its next commit', () => {
  const delegate = new ThreeRenderDelegateInterface({usdRoot: new Group()});
  const mesh = delegate.createRPrim('mesh', '/AnimatedUV');
  mesh.setVisibilityState(true);
  mesh.updateGeometry([0,0,0, 1,0,0, 0,1,0], [0,1,2]);
  mesh.updatePrimvar('st', [0,0, 1,0], 2, 'facevarying');
  delegate.CommitResources();
  assert.equal(mesh._mesh.visible, false);
  mesh.updatePrimvar('st', [0,0, 1,0, 0,1], 2, 'facevarying');
  delegate.CommitResources();
  assert.equal(mesh._mesh.visible, true);
  delegate.dispose();
});

test('animated bounds follow referenced vertices for meshes and their instances', () => {
  const delegate = new ThreeRenderDelegateInterface({usdRoot: new Group()});
  try {
    const mesh = delegate.createRPrim('mesh', '/Skin');
    const points = [0,0,0, 1,0,0, 0,1,0, 30,0,0];
    mesh.updateGeometry(points, [0,1,2, 1,3,2]);
    mesh.setInstanceTransforms(new Matrix4().makeTranslation(10,0,0).elements, 1);
    assert.equal(mesh._instancedMesh.boundingBox.max.x, 40);
    mesh.updateGeometry(points, [0,1,2, 2,1,0]);
    points[3] = 2;
    mesh.updatePoints(points);
    assert.equal(mesh._geometry.boundingBox.max.x, 2);
    assert.ok(mesh._geometry.boundingSphere.radius < 2);
    mesh._instancedMesh.computeBoundingBox();
    assert.equal(mesh._instancedMesh.boundingBox.max.x, 12);
  } finally { delegate.dispose(); }
});
