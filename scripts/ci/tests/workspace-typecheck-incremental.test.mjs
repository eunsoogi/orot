import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(repositoryRoot, relativePath), 'utf8'));
}

// Verify that every workspace package shares incremental noEmit config and writes
// .tsbuildinfo only into the gitignored root .cache/tsbuildinfo directory.
test('configures incremental noEmit tsbuildinfo caches across all workspace packages', () => {
  const packageBase = readJson('tsconfig.package.base.json');
  assert.equal(packageBase.compilerOptions.incremental, true);
  assert.equal(packageBase.compilerOptions.noEmit, true);
  assert.equal(packageBase.compilerOptions.strict, true);

  const packageNames = readdirSync(join(repositoryRoot, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.equal(packageNames.length, 9);

  const buildInfoFiles = new Set();

  const mobileConfig = readJson('apps/mobile/tsconfig.json');
  assert.equal(mobileConfig.extends, '@react-native/typescript-config');
  assert.equal(mobileConfig.compilerOptions.incremental, true);
  assert.equal(
    mobileConfig.compilerOptions.tsBuildInfoFile,
    '../../.cache/tsbuildinfo/mobile.tsbuildinfo',
  );
  buildInfoFiles.add(mobileConfig.compilerOptions.tsBuildInfoFile);

  for (const name of packageNames) {
    const config = readJson(`packages/${name}/tsconfig.json`);
    assert.equal(config.extends, '../../tsconfig.package.base.json');
    const expected = `../../.cache/tsbuildinfo/${name}.tsbuildinfo`;
    assert.equal(config.compilerOptions.tsBuildInfoFile, expected);
    assert.equal(buildInfoFiles.has(expected), false);
    buildInfoFiles.add(expected);
  }

  assert.equal(buildInfoFiles.size, 10);
});

// Verify root scripts run workspace packages in parallel without recursing on root,
// .gitignore excludes .cache/, and the unit-test workflow caches .cache/tsbuildinfo.
test('runs workspace typecheck and lint in parallel with gitignored CI tsbuildinfo cache', () => {
  const rootPackage = readJson('package.json');
  assert.equal(rootPackage.scripts.typecheck, "pnpm --filter '@orot/*' --parallel run typecheck");
  assert.equal(
    rootPackage.scripts['lint:workspace'],
    "pnpm --filter '@orot/*' --parallel run lint",
  );

  const gitignore = readFileSync(join(repositoryRoot, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.cache\/$/m);

  const unitTestWorkflow = readFileSync(
    join(repositoryRoot, '.github/workflows/unit-test.yml'),
    'utf8',
  );
  assert.match(unitTestWorkflow, /uses: actions\/cache@[0-9a-f]{40}/);
  assert.match(unitTestWorkflow, /path: \.cache\/tsbuildinfo/);
  assert.match(
    unitTestWorkflow,
    /key: tsbuildinfo-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-node-\$\{\{ env\.EXPECTED_NODE_VERSION \}\}-\$\{\{ hashFiles\(/,
  );
});
