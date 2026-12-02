import { writeFileSync } from 'node:fs';
import { browserModuleAssets } from './browser-module-assets.mjs';

for (const [name, contents] of browserModuleAssets) {
  writeFileSync(new URL('../public/modules/' + name, import.meta.url), contents);
}
