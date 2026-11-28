import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, PerspectiveCamera, Mesh, BoxGeometry, ShaderMaterial } from 'three';
import { createRenderModes } from '../../src/renderers/index.js';
function setup(loadPathTracer) {
    const scene = new Scene(), camera = new PerspectiveCamera();
    const renderer = { domElement: { style: { opacity: '0.7' } }, toneMappingExposure: 1, render() {}, getDrawingBufferSize(target) { return target.set(100, 80); } };
    const canvas = { hidden: false };
    return { scene, renderer, canvas, create: () => createRenderModes({ scene, camera, renderer, canvas, loadPathTracer }) };
}

test('cancelling or disposing a pending path tracer releases its device without changing caller-owned DOM', async () => {
    for (const dispose of [false, true]) {
        let finish, started;
        const initialized = new Promise(resolve => { started = resolve; });
        let engine;
        class Engine {
            constructor() { engine = this; this.disposals = 0; }
            init() { started(); return new Promise(resolve => { finish = resolve; }); }
            dispose() { this.disposals++; }
        }
        const state = setup(async () => ({ Engine })), modes = await state.create();
        const pending = modes.setMode('pathtraced');
        await initialized;
        if (dispose) modes.dispose(); else await modes.setMode('basic');
        finish(); await pending;
        assert.equal(engine.disposals, 1);
        assert.equal(modes.mode, 'basic');
        assert.equal(state.renderer.domElement.style.opacity, '0.7');
        modes.dispose(); modes.dispose();
        assert.equal(engine.disposals, 1);
        assert.equal(state.canvas.hidden, false);
    }
});

test('unsupported custom shaders keep the current view and never load the optional tracer', async () => {
    let imports = 0;
    const state = setup(async () => { imports++; throw new Error('must not load'); });
    const mesh = new Mesh(new BoxGeometry(), new ShaderMaterial()); state.scene.add(mesh);
    const modes = await state.create();
    await assert.rejects(modes.setMode('pathtraced'), /does not yet support ShaderMaterial/);
    assert.equal(modes.mode, 'basic'); assert.equal(imports, 0);
    assert.equal(state.renderer.domElement.style.opacity, '0.7');
    modes.dispose(); mesh.geometry.dispose(); mesh.material.dispose();
});

test('bloom settings reject invalid values atomically and remain optional on legacy renderers', async () => {
    const state = setup(), modes = await state.create();
    assert.equal(modes.settings.bloom, false);
    for (const settings of [{bloom:true}, {bloom:'yes'}, {bloomStrength:Infinity}, {bloomThreshold:-1}, {bloomRadius:1.01}]) {
        const before = modes.settings;
        await assert.rejects(modes.setSettings(settings), /Bloom|bloom/);
        assert.deepEqual(modes.settings, before);
    }
    await modes.setSettings({bloomStrength:2,bloomRadius:0.75,bloomThreshold:3});
    assert.equal(modes.settings.bloomStrength,2);
    modes.dispose();
});


test('path tracing rejects both legacy CubeUV atlases and r187 cubemap PMREMs before loading a tracer', async () => {
    for (const environment of [{ mapping: 306 }, { isPMREMTexture: true }]) {
        let imports = 0;
        const state = setup(async () => { imports++; throw new Error('must not load'); });
        state.scene.environment = environment;
        const modes = await state.create();
        await assert.rejects(modes.setMode('pathtraced'), /PMREM-only environments/);
        assert.equal(imports, 0);
        assert.equal(modes.mode, 'basic');
        modes.dispose();
    }
});

test('scrubbing a prepared view only prepares again for newly visible or changed resources', async () => {
    const {createScenePreparation} = await import('../../src/renderers/scenePreparation.js');
    const scene = new Scene(), camera = new PerspectiveCamera(45, 1, 0.1, 100);
    const near = new Mesh(new BoxGeometry()), far = new Mesh(new BoxGeometry());
    near.position.z = far.position.z = -3;
    far.position.x = 10;
    scene.add(near, far);
    const prepare = createScenePreparation(scene);
    const compiled = [];
    const seek = () => prepare(camera, camera, async root => { compiled.push(root); });
    await seek();
    camera.position.x = 0.1;
    await seek();
    assert.deepEqual(compiled, [scene]);
    camera.position.x = 10;
    await assert.rejects(prepare(camera, camera, async () => { throw Error('Interrupted'); }));
    await seek();
    assert.deepEqual(compiled, [scene, far]);
    camera.position.x = 0;
    await seek();
    assert.deepEqual(compiled, [scene, far]);
    near.material.needsUpdate = true;
    await seek();
    assert.deepEqual(compiled, [scene, far, near]);
});
