import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { NARROWABLE_CHECKS } from '../ci/check-scope.mjs';
import { buildInventory, formatInventory, getPolicy, getRepositoryRoot } from './inventory.mjs';
import { runFormat } from './format.mjs';
import { runLint } from './lint.mjs';
import {
  parseQualityArguments,
  selectPlatformEntries,
  selectQualityTools,
  selectSurfaceEntries,
} from './platforms.mjs';
import { selectAffectedEntries } from './affected.mjs';
import { createQualityTools, requireFile } from './process.mjs';

const root = getRepositoryRoot();
const cache = join(root, 'node_modules/.cache/orot-quality');
const versions = JSON.parse(
  await readFile(new URL('./tool-versions.json', import.meta.url), 'utf8'),
);
const policy = getPolicy();
const { capture } = createQualityTools(root);

function qualityEnvironment(selection) {
  // CI selects one platform partition; only its pinned tools should be required on that runner.
  const binaryPaths = Object.fromEntries(
    Object.entries(selection.tools).map(([name, spec]) => [
      name,
      join(cache, spec.cachePath, spec.binary),
    ]),
  );
  const missing = Object.values(binaryPaths).filter((path) => !requireFile(path));
  if (missing.length > 0) {
    throw new Error(
      `Pinned tools are missing; run pnpm install and pnpm quality:setup -- --platform ${selection.platform}`,
    );
  }
  const pathEntries = Object.values(binaryPaths).map((path) => dirname(path));
  // Keep the pinned Ruby bundle separate while prepending only selected tools to the inherited PATH.
  const env = {
    ...process.env,
    BUNDLE_GEMFILE: join(root, 'scripts/quality/Gemfile'),
    PATH: [...pathEntries, process.env.PATH || ''].join(':'),
  };
  for (const [name, executable] of Object.entries(binaryPaths)) {
    const output = capture(executable, ['--version'], env);
    if (!output.includes(selection.tools[name].version)) {
      throw new Error(`${name} version mismatch: ${output}`);
    }
  }
  const prettier = capture('pnpm', ['exec', 'prettier', '--version'], env);
  if (prettier !== '3.9.9') throw new Error(`Prettier version mismatch: ${prettier}`);
  const eslint = capture('pnpm', ['exec', 'eslint', '--version'], env);
  if (!eslint.includes('8.57.1')) throw new Error(`ESLint version mismatch: ${eslint}`);
  return { env };
}

function entriesWithout(entries, rawOptions, command) {
  if (rawOptions.length === 0) return entries;
  if (!['lint', 'format:check', 'format:write'].includes(command)) {
    throw new Error('Path exclusions are only available for a focused quality invocation');
  }
  // CI uses the complete inventory; exclusions are only for an explicitly owner-gated local run.
  const excluded = [];
  for (let index = 0; index < rawOptions.length; index += 1) {
    if (rawOptions[index] !== '--exclude' || !rawOptions[index + 1]) {
      throw new Error('Use --exclude <exact-path-or-directory-prefix>');
    }
    const path = rawOptions[index + 1];
    if (path.startsWith('/') || path.includes('..') || path.includes('\\')) {
      throw new Error(`Invalid repository-relative exclusion: ${path}`);
    }
    excluded.push(path);
    index += 1;
  }
  const matches = (path) =>
    excluded.some((item) => (item.endsWith('/') ? path.startsWith(item) : path === item));
  const skipped = entries.filter((entry) => entry.kind === 'surface' && matches(entry.path));
  console.log(`Explicitly withheld from this invocation (${skipped.length} files):`);
  for (const entry of skipped) console.log(`  ${entry.path}`);
  return entries.filter((entry) => entry.kind !== 'surface' || !matches(entry.path));
}

async function main() {
  const command = process.argv[2];
  if (!['inventory', 'lint', 'format:check', 'format:write'].includes(command)) {
    throw new Error('Use inventory, lint, format:check, or format:write');
  }
  const { platform, surface, affected, remaining } = parseQualityArguments(process.argv.slice(3));
  if (command === 'inventory' && (platform !== 'all' || remaining.length > 0)) {
    throw new Error('Run the full inventory without platform filters or path exclusions');
  }
  if (surface && command !== 'lint') {
    throw new Error('--surface is available only for a lint invocation');
  }
  if (surface && remaining.length > 0) {
    throw new Error('surface selection cannot be combined with path exclusions');
  }
  if (affected && (!['lint', 'format:check'].includes(command) || remaining.length > 0)) {
    throw new Error('--affected is available only for a lint or format check without exclusions');
  }
  // ShellCheck and actionlint read other files, so those surfaces must stay complete.
  if (affected && command === 'lint' && !Object.hasOwn(NARROWABLE_CHECKS, surface ?? '')) {
    throw new Error(`Lint surface cannot be narrowed: ${surface ?? 'all'}`);
  }
  // Validate every maintained path before any leaf check narrows work to one language surface.
  const inventory = await buildInventory();
  const platformEntries = selectPlatformEntries(inventory, policy, platform);
  const selectedEntries = surface
    ? selectSurfaceEntries(platformEntries, policy, surface)
    : platformEntries;
  const narrowed = affected
    ? selectAffectedEntries(selectedEntries)
    : { entries: selectedEntries, complete: true };
  const entries = entriesWithout(narrowed.entries, remaining, command);
  if (command === 'inventory') {
    console.log(formatInventory(entries));
    return;
  }
  if (!surface && !entries.some((entry) => entry.kind === 'surface') && narrowed.complete) {
    throw new Error(`No maintained files are selected for the ${platform} quality invocation`);
  }
  const selection = selectQualityTools(versions, `${process.platform}-${process.arch}`, platform);
  const { env } = qualityEnvironment(selection);
  console.log(
    `Checking ${entries.filter((entry) => entry.kind === 'surface').length} maintained files across ${surface || Object.keys(policy.surfaces).length} configured quality surface(s) on ${platform}.`,
  );
  if (command === 'lint') {
    const binaryPaths = Object.fromEntries(
      Object.entries(selection.tools).map(([name, spec]) => [
        name,
        join(cache, spec.cachePath, spec.binary),
      ]),
    );
    runLint({ entries, env, clang: binaryPaths.clangFormat, binaryPaths, root });
  } else {
    const binaryPaths = Object.fromEntries(
      Object.entries(selection.tools).map(([name, spec]) => [
        name,
        join(cache, spec.cachePath, spec.binary),
      ]),
    );
    await runFormat({
      entries,
      mode: command,
      env,
      clang: binaryPaths.clangFormat,
      root,
      binaryPaths,
      policy,
    });
  }
}

main().catch((error) => {
  console.error(`Quality check failed: ${error.message}`);
  process.exitCode = 1;
});
