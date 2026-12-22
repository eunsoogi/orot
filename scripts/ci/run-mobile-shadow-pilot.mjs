import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listMobileTestFiles,
  resolveActiveDirectFileReaders,
} from './mobile-direct-reader-inventory.mjs';
import {
  compareShadowWithAuthoritative,
  mergeAuthoritativeShardResults,
  sanitizeJestResults,
} from './mobile-shadow-compare.mjs';
import { computeShadowSelection } from './mobile-shadow-selector.mjs';
import { readGitFileAtRevision, runGitUnifiedZeroDiff } from './mobile-test-diff-parser.mjs';
import { resolveCurrentToolchainVersions } from './mobile-test-map-collector.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function readJsonOrNull(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function appendStepSummary(report) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const pct =
    typeof report.selectedFraction === 'number'
      ? `${(report.selectedFraction * 100).toFixed(1)}%`
      : 'n/a';
  const lines = [
    '### Mobile Shadow Selection Pilot (No Tests Skipped)',
    `- **Status**: \`${report.comparisonStatus}\` (qualifying: \`${report.qualifying}\`)`,
    `- **Mode**: \`${report.mode ?? 'n/a'}\` | **Selected**: ${report.selectedCount ?? 0}/${report.totalTests ?? 0} (${pct})`,
    `- **Direct Readers Included**: ${report.directReaderCount ?? 0}`,
    `- **Same-PR Reuse Proposed**: ${report.samePrReuseProposedCount ?? 0}`,
    `- **Authoritative Suites**: ${report.authoritativeTotalSuites ?? 0} (failed: ${report.authoritativeFailedCount ?? 0})`,
    `- **False Negatives**: ${report.falseNegatives.length}`,
    `- **Fallback Reasons**: ${report.fallbackReasons?.length ? report.fallbackReasons.join(', ') : 'None'}`,
    '',
  ];
  appendFileSync(summaryPath, `${lines.join('\n')}\n`, 'utf8');
}

function runSanitize(argv) {
  const [input, output] = argv;
  if (!input || !output) throw new Error('Usage: sanitize <raw-jest-json> <sanitized-json>');
  const sanitized = sanitizeJestResults(readJsonOrNull(resolve(input)), REPO_ROOT);
  writeJson(resolve(output), sanitized);
  console.log(
    `Sanitized Jest results: complete=${sanitized.complete} passed=${sanitized.passedTests.length} failed=${sanitized.failedTests.length}`,
  );
}

function runShadow(argv) {
  const opts = {
    mapPath: '',
    baseSha: '',
    headSha: '',
    output: '',
    planOutput: '',
    priorRunPath: '',
    shardPaths: [],
    expectedShards: 3,
    prNumber: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--map' && argv[i + 1]) opts.mapPath = resolve(argv[++i]);
    else if (arg === '--base' && argv[i + 1]) opts.baseSha = argv[++i];
    else if (arg === '--head' && argv[i + 1]) opts.headSha = argv[++i];
    else if (arg === '--output' && argv[i + 1]) opts.output = resolve(argv[++i]);
    else if (arg === '--plan-output' && argv[i + 1]) opts.planOutput = resolve(argv[++i]);
    else if (arg === '--prior-run' && argv[i + 1]) opts.priorRunPath = resolve(argv[++i]);
    else if (arg === '--shard-result' && argv[i + 1]) opts.shardPaths.push(resolve(argv[++i]));
    else if (arg === '--expected-shards' && argv[i + 1]) opts.expectedShards = Number(argv[++i]);
    else if (arg === '--pr' && argv[i + 1]) opts.prNumber = Number(argv[++i]);
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!opts.baseSha || !opts.headSha || !opts.output) {
    throw new Error(
      'Usage: compare --base <sha> --head <sha> --output <file> [--map <file>] [--shard-result <file>...]',
    );
  }

  const map = readJsonOrNull(opts.mapPath);
  // The shards tested this checkout, which on a pull request is the merge with its base. Comparing it
  // with the map's own revision keeps line numbers exact and includes changes merged since the map.
  const diffBaseSha = map?.commitSha ?? opts.baseSha;
  let diffHeadSha = opts.headSha;
  let diffEntries = null;
  try {
    diffHeadSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    diffEntries = runGitUnifiedZeroDiff(diffBaseSha, diffHeadSha, REPO_ROOT, { direct: true });
  } catch {
    diffEntries = null;
  }
  const allHeadTests = listMobileTestFiles(REPO_ROOT);
  const directReaders = resolveActiveDirectFileReaders(REPO_ROOT, allHeadTests);
  const plan = computeShadowSelection({
    map,
    diffEntries,
    allHeadTests,
    directReaders,
    baseSha: opts.baseSha,
    headSha: opts.headSha,
    diffBaseSha,
    diffHeadSha,
    currentVersions: resolveCurrentToolchainVersions(REPO_ROOT),
    readFileAtRev: (sha, relPath) => readGitFileAtRevision(sha, relPath, REPO_ROOT),
    previousPrRun: readJsonOrNull(opts.priorRunPath),
  });
  if (opts.planOutput) writeJson(opts.planOutput, plan);

  const shards = opts.shardPaths.map(readJsonOrNull).filter(Boolean);
  const authoritative = mergeAuthoritativeShardResults(shards, opts.expectedShards);
  const report = compareShadowWithAuthoritative({
    shadowPlan: plan,
    authoritativeResult: authoritative,
    prNumber: opts.prNumber,
    headSha: opts.headSha,
  });
  writeJson(opts.output, report);
  appendStepSummary(report);
  console.log(
    `Shadow pilot: status=${report.comparisonStatus} mode=${report.mode ?? 'n/a'} selected=${report.selectedCount ?? 0}/${report.totalTests ?? 0} falseNegatives=${report.falseNegatives.length}`,
  );
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'sanitize') runSanitize(rest);
else if (command === 'compare') runShadow(rest);
else {
  throw new Error('Usage: node scripts/ci/run-mobile-shadow-pilot.mjs <sanitize|compare> ...');
}
