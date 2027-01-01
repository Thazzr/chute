// Writes out/tizen/, the folder Samsung's tools sign into a .wgt: dist/ with tizen/config.xml and
// the icon. Launch parameters come from the environment (see scripts/launch-params.mjs), e.g.
// PROBE=1 npm run package:tizen for the diagnostics probe.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLaunchParams } from './launch-params.mjs';
import { tizenConfig, tizenHtml } from './package-tizen-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'out/tizen');
const read = (path) => readFileSync(resolve(root, path), 'utf-8');

rmSync(out, { recursive: true, force: true });
cpSync(resolve(root, 'dist'), out, { recursive: true });
cpSync(resolve(root, 'tizen/icon.png'), resolve(out, 'icon.png'));
const { version } = JSON.parse(read('package.json'));
writeFileSync(resolve(out, 'config.xml'), tizenConfig(read('tizen/config.xml'), version));
const params = buildLaunchParams(process.env);
writeFileSync(resolve(out, 'index.html'), tizenHtml(read('dist/index.html'), params));
console.log(`Wrote ${out} (version ${version}, launch parameters ${JSON.stringify(params)})`);
