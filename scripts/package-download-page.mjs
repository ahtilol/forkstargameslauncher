import { access, copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const pageSource = path.join(root, 'website');
const pageOutput = path.join(root, 'release', 'download-page');
const installerName = `Forkstar Games Launcher Setup ${pkg.version}.exe`;
const installerPath = path.join(root, 'release', installerName);

await access(installerPath);
await mkdir(pageOutput, { recursive: true });
await cp(pageSource, pageOutput, { recursive: true, force: true });
await copyFile(installerPath, path.join(pageOutput, installerName));

const indexPath = path.join(pageOutput, 'index.html');
const html = await readFile(indexPath, 'utf8');
const sourceHref = `../release/${installerName.replaceAll(' ', '%20')}`;
const localHref = `./${installerName.replaceAll(' ', '%20')}`;
if (!html.includes(sourceHref)) throw new Error(`Could not find the source installer link ${sourceHref}.`);
await writeFile(indexPath, html.replaceAll(sourceHref, localHref));

console.log(`Packaged download page at ${pageOutput}`);
