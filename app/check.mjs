import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

for (const dir of ['app', 'core', 'identity', 'terms', 'meeting', 'handoff', 'samples', 'tests']) {
  for (const file of readdirSync(dir).filter((file) => file.endsWith('.mjs')).sort()) {
    const result = spawnSync(process.execPath, ['--check', join(dir, file)], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
