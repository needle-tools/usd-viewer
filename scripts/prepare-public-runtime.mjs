import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import './prepare-static-assets.mjs';
import './prepare-kinematics.mjs';
import { bindingsDirectory, prepareSparkRuntime, viewerBuild } from './viewer-build.cjs';

const root = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));

const publicDirectory = join(root, 'public');
const sparkTextures = prepareSparkRuntime(root, publicDirectory);
writeFileSync(join(publicDirectory, 'viewer-build.json'), JSON.stringify(viewerBuild(root, { sparkTextures })) + '\n');

const bindings = bindingsDirectory(root);
const publicUsd = join(publicDirectory, 'usd');
if (bindings === publicUsd || bindings.startsWith(publicUsd + sep)) {
  throw new Error('Stage the plugin host outside public/usd before preparing static assets.');
}
const copies = [
  { from: join(root, 'node_modules', '@needle-tools', 'simready', 'src'), to: join(root, 'public', 'simready'), label: '/simready' },
  { from: join(root, 'node_modules', 'three-mesh-bvh', 'build', 'index.umd.cjs'), to: join(root, 'public', 'modules', 'mesh-bvh.umd.js'), label: '/modules/mesh-bvh.umd.js' },
  { from: join(root, 'node_modules', 'dockview-core', 'dist'), to: join(root, 'public', 'dockview'), label: '/dockview' },
  { from: join(root, 'node_modules', 'three-mesh-bvh'), to: join(root, 'public', 'three-mesh-bvh'), label: '/three-mesh-bvh' },
  { from: join(root, "node_modules", "@meimu", "mutracer"), to: join(root, "public", "mutracer"), label: "/mutracer" },
  { from: join(root, "node_modules", "oidn-webgpu"), to: join(root, "public", "oidn-webgpu"), label: "/oidn-webgpu" },
  {
    from: join(root, 'node_modules', '@dimforge', 'rapier3d-compat', 'dist'),
    to: join(root, 'public', 'rapier'),
    label: '/rapier',
  },
  {
    from: join(root, "usd-wasm", "src"),
    to: join(root, "public", "usd"),
    label: "/usd",
  },
  {
    from: join(root, "node_modules", "@needle-tools", "materialx"),
    to: join(root, "public", "materialx"),
    label: "/materialx",
  },
  {
    from: bindings, to: join(publicUsd, 'bindings'), label: '/usd/bindings',
  },
  {
    from: join(root, "usd-wasm", "tests", "fixtures"),
    to: join(root, "public", "test-fixtures"),
    label: "/test-fixtures",
  },
];

// Remove generated assets left by the retired optional renderer.
rmSync(join(root, 'public', 'three-gpu-pathtracer'), { recursive: true, force: true });

for (const copy of copies) {
  if (!existsSync(copy.from)) {
    throw new Error(`Missing ${copy.from}. Run npm install before preparing ${copy.label}.`);
  }
  rmSync(copy.to, { recursive: true, force: true });
  cpSync(copy.from, copy.to, {
    recursive: true,
    dereference: true,
    filter(source) {
      if (copy.label === '/usd' && source === join(copy.from, 'bindings')) return false;
      if (copy.label === '/rapier') {
        return source === copy.from || source === join(copy.from, 'rapier.mjs') || source === join(copy.from, 'package.json');
      }
      const relativeSource = source.startsWith(copy.from) ? source.slice(copy.from.length) : source;
      if (copy.label === '/test-fixtures' && (
        /validation\.json$/.test(relativeSource)
        || /[\\/]lighting-mdl[\\/]references[\\/]mdl-[^\\/]+\.json$/.test(relativeSource)
      )) return false;
      return !relativeSource.split(/[\\/]/).includes("node_modules")
        && !(source.endsWith("/dist") && copy.label !== "/oidn-webgpu" && copy.label !== "/dockview")
        && !source.endsWith("/.DS_Store");
    },
  });
  console.log(`Prepared ${copy.label}: ${copy.to}`);
}

