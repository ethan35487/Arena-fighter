// Runs every test/*.test.ts in turn (stops at the first failure).
// New test files are picked up automatically, so PRs never have to edit package.json to add one.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const dir = new URL('.', import.meta.url).pathname;
const files = readdirSync(dir).filter((f) => f.endsWith('.test.ts')).sort();
for (const f of files) {
  const r = spawnSync('npx', ['tsx', dir + f], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log(`all ${files.length} test files passed`);
