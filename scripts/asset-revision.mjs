import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export function assetRevision(root) {
  const hash = createHash('sha256');
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) hash.update(relative(root, path).replaceAll('\\', '/')).update('\0').update(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'));
    }
  };
  walk(join(root, 'src'));
  for (const file of ['package-lock.json', 'dev/bake-resources.ts', 'scripts/bake-resources.mjs']) hash.update(readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n'));
  return hash.digest('hex');
}
