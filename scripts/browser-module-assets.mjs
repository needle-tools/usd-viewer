import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));

async function buildBrowserModule(entry, filename, extraNotice) {
  const notice = filename + '.LICENSE.txt';
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], outfile: filename,
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
    minify: true, legalComments: 'linked', metafile: true, write: false,
    footer: { js: `/* Third-party licenses: ${notice} */` },
  });

  const packages = new Set();
  for (const input of Object.keys(result.metafile.inputs)) {
    let folder = dirname(resolve(root, input));
    while (!existsSync(join(folder, 'package.json')) && dirname(folder) !== folder) folder = dirname(folder);
    if (folder !== root && existsSync(join(folder, 'package.json'))) packages.add(folder);
  }
  const notices = [];
  for (const folder of [...packages].sort()) {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const license = readdirSync(folder).find(name => /^licen[cs]e(?:$|\.)/i.test(name));
    let text;
    if (license) text = readFileSync(join(folder, license), 'utf8');
    else if (pkg.license) {
      const readme = readFileSync(join(folder, 'README.md'), 'utf8');
      text = `License declared by package.json: ${pkg.license}\n${readme.match(/# License[\s\S]*$/i)?.[0] || ''}`;
    }
    if (!text) throw new Error(`Missing bundled license for ${pkg.name}`);
    notices.push(`${pkg.name} ${pkg.version}\n${JSON.stringify(pkg.repository || pkg.homepage || '')}\n\n${text}`);
  }
  if (extraNotice) notices.push(extraNotice);
  const files = result.outputFiles.map(file => [basename(file.path), file.text]);
  files.push([notice, notices.join('\n\n----------------------------------------\n\n')]);
  return files;
}

// The EXRLoader source carries the TinyEXR and OpenEXR redistribution notices.
// The original line comments are removed by minification.
const loaderSource = readFileSync(fileURLToPath(import.meta.resolve('three/addons/loaders/EXRLoader.js')), 'utf8');
const exrNotice = loaderSource.match(/^\/\/ Referred to .*?^\/\/ \/\/ End of OpenEXR license[^\n]*/ms)?.[0];
export const browserModuleAssets = new Map((await Promise.all([
  buildBrowserModule(fileURLToPath(import.meta.resolve('closed-chain-ik/core')), 'kinematics.js'),
  buildBrowserModule('scripts/exr-texture.worker.mjs', 'exr-texture.worker.js', exrNotice),
])).flat());
