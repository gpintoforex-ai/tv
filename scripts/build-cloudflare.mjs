import { cp, mkdir, readdir, rm, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
// Only deploy this explicit public allowlist, never the repository or credentials.
await mkdir(output, { recursive: true });
for (const entry of await readdir(output)) await rm(path.join(output, entry), { recursive: true, force: true });
for (const file of ['index.html', 'admin.html', 'app.js', 'admin.js', 'drive.js', 'styles.css']) {
  await copyFile(path.join(root, file), path.join(output, file));
}
await cp(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true });
await mkdir(path.join(output, 'config'), { recursive: true });
await copyFile(path.join(root, 'config/playlist.json'), path.join(output, 'config/playlist.json'));
console.log('Cloudflare: ficheiros públicos preparados em dist/.');
