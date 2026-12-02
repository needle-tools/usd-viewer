import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    BoxGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial,
    PlaneGeometry, Scene, SphereGeometry, TorusGeometry, Vector2,
} from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

globalThis.FileReader ??= class {
    readAsArrayBuffer(blob) {
        blob.arrayBuffer().then(result => { this.result = result; this.onloadend(); });
    }
    readAsDataURL(blob) {
        blob.arrayBuffer().then(bytes => {
            this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
            this.onloadend();
        });
    }
};

const output = fileURLToPath(new URL('../tests/fixtures/coverage/gltf-composition/models/', import.meta.url));
const exporter = new GLTFExporter();

function paint(name, color, metalness = 0.18, roughness = 0.38) {
    const material = new MeshStandardMaterial({ color, metalness, roughness });
    material.name = name;
    return material;
}

function part(parent, name, geometry, material, x, y, z) {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
}

const chassis = paint('Graphite', 0x263646, 0.4);
const pale = paint('Ceramic', 0xe7dcbf);
const lavender = paint('Lavender', 0x9086e5, 0.26);
const jade = paint('Jade', 0x247f78, 0.25);
const amber = paint('Amber', 0xf0a046, 0.2);

const receiver = new Scene();
const mount = new Group();
mount.name = 'Mount';
receiver.add(mount);
part(mount, 'Foot', new CylinderGeometry(.63, .73, .20, 32), chassis, 0, .10, 0);
part(mount, 'Column', new CylinderGeometry(.18, .24, .60, 24), pale, 0, .47, 0);
part(mount, 'Collar', new CylinderGeometry(.29, .29, .10, 32), amber, 0, .72, 0);

const antenna = new Group();
antenna.name = 'Antenna';
antenna.position.y = .79;
antenna.rotation.x = .55;
receiver.add(antenna);
const profile = [[.025, 0], [.28, .035], [.55, .14], [.78, .29], [.88, .41],
    [.88, .47], [.76, .35], [.54, .22], [.26, .12], [.025, .09]];
part(antenna, 'Reflector', new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), 40), lavender, 0, 0, 0);
part(antenna, 'Rim', new TorusGeometry(.875, .028, 8, 40), pale, 0, .434, 0).rotation.x = Math.PI / 2;
part(antenna, 'Feed', new CylinderGeometry(.032, .05, .72, 12), chassis, 0, .42, 0);
part(antenna, 'FeedCap', new SphereGeometry(.115, 16, 10), amber, 0, .82, 0);

const beacon = new Scene();
const cabinet = new Group();
cabinet.name = 'Cabinet';
beacon.add(cabinet);
part(cabinet, 'Foot', new BoxGeometry(1.43, .18, .88), chassis, 0, .09, 0);
part(cabinet, 'Body', new BoxGeometry(1.29, .94, .72), jade, 0, .65, 0);
part(cabinet, 'Crown', new BoxGeometry(1.35, .10, .78), pale, 0, 1.16, 0);
part(cabinet, 'Bezel', new BoxGeometry(1.14, .63, .054), chassis, 0, .71, .369);
part(cabinet, 'Badge', new PlaneGeometry(1.02, .51), pale, 0, .71, .399);
part(cabinet, 'Lamp', new SphereGeometry(.15, 20, 12), amber, 0, 1.30, 0);
for (const x of [-.47, 0, .47]) {
    part(cabinet, 'StatusLight', new CylinderGeometry(.038, .038, .03, 12), amber, x, .276, .365)
        .rotation.x = Math.PI / 2;
}

function badgePixels() {
    const width = 256, height = 128;
    const bytes = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const frame = x < 5 || x >= 251 || y < 5 || y >= 123;
            const grid = x % 16 === 0 || y % 16 === 0;
            const distance = Math.hypot(x - 181, y - 64);
            const rings = Math.abs(distance - 25) < 2 || Math.abs(distance - 43) < 2;
            const pulse = x >= 20 && x < 134 && Math.abs(y - (75 + 18 * Math.sin(x / 8) * Math.sin(x / 28))) < 3;
            const marker = Math.hypot(x - 194, y - 47) < 7;
            const color = frame ? [237, 167, 71] : marker ? [255, 215, 132]
                : pulse || rings ? [102, 235, 206] : grid ? [37, 87, 97] : [12, 45, 59];
            bytes.set([...color, 255], (y * width + x) * 4);
        }
    }
    return bytes;
}

const temporary = mkdtempSync(join(tmpdir(), 'gltf-composition-'));
try {
    const rawReceiver = join(temporary, 'receiver.glb');
    writeFileSync(rawReceiver, new Uint8Array(await exporter.parseAsync(receiver, { binary: true })));
    execFileSync('gltf-transform', ['draco', rawReceiver, join(output, 'receiver.glb')], { stdio: 'inherit' });

    const gltf = await exporter.parseAsync(beacon, { binary: false });
    writeFileSync(join(output, 'beacon.gltf'), JSON.stringify(gltf, null, 2) + '\n');

    const rawBadge = join(temporary, 'badge.rgba');
    writeFileSync(rawBadge, badgePixels());
    execFileSync('ktx', [
        'create', '--raw', '--width', '256', '--height', '128', '--format', 'R8G8B8A8_SRGB',
        '--encode', 'uastc', '--threads', '1', rawBadge, join(output, 'badge.ktx2'),
    ], { stdio: 'inherit' });
} finally {
    rmSync(temporary, { recursive: true, force: true });
}
