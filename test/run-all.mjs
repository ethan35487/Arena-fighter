// Runs every test/*.test.ts and reports all failing files (exit 1 if any fail).
// New test files are picked up automatically, so PRs never have to edit package.json to add one.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const dir = new URL('.', import.meta.url).pathname;
const files = readdirSync(dir).filter((f) => f.endsWith('.test.ts')).sort();
const failed = [];
for (const f of files) {
  const r = spawnSync('npx', ['tsx', dir + f], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(f);
}
if (failed.length) {
  console.error(`\n${failed.length} of ${files.length} test files failed:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
console.log(`all ${files.length} test files passed`);
