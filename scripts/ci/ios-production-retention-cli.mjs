import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTION_CACHE_REF, planProductionCacheRetention } from './ios-production-retention.mjs';
import { inspectLiveProductionCaches, redactSecrets } from './ios-production-retention-api.mjs';
import {
  applyProductionCacheRetention,
  emptyApplyResult,
} from './ios-production-retention-apply.mjs';
import { buildCompactSummary, formatRetentionLogLine } from './ios-production-retention-report.mjs';

const FORBIDDEN_FLAGS = new Set(['--delete', '--execute']);
const UNSAFE_FLAG_ERROR =
  'Use safe default --dry-run or explicit --apply; arbitrary delete flags are rejected.';
const PR_EVENTS = new Set(['pull_request', 'pull_request_target']);
const CONSISTENCY_BLOCK_REASONS = new Set([
  'expected_retained_key_not_newest',
  'expected_retained_key_missing',
]);

function clampInt(value, fallback, min, max) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    apply: false,
    diagnosticOnly: false,
    fullInventory: false,
    jsonOut: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (FORBIDDEN_FLAGS.has(arg)) throw new Error(UNSAFE_FLAG_ERROR);
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--diagnostic-only') options.diagnosticOnly = true;
    else if (arg === '--full-inventory') options.fullInventory = true;
    else if (arg === '--json-out') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('Missing path after --json-out.');
      options.jsonOut = value;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.dryRun && options.apply) throw new Error('Cannot combine --dry-run and --apply.');
  if (!options.apply) options.dryRun = true;
  return options;
}

/** Block deletion on PR events, fork repositories, or any explicit non-main ref. */
export function isApplyAllowedInEnvironment(env) {
  if (PR_EVENTS.has(env?.GITHUB_EVENT_NAME ?? '')) return false;
  if (env?.OROT_PRODUCTION_REPOSITORY_FORK === 'true') return false;
  if (env?.GITHUB_REF && env.GITHUB_REF !== PRODUCTION_CACHE_REF) return false;
  if (env?.GITHUB_ACTIONS === 'true') return env.GITHUB_REF === PRODUCTION_CACHE_REF;
  return true;
}

function readWorkflowContext(env) {
  const cacheHit = env.OROT_PRODUCTION_CACHE_HIT === 'true';
  const primaryKey = env.OROT_PRODUCTION_CACHE_PRIMARY_KEY || undefined;
  const rawSaveOutcome = env.OROT_PRODUCTION_CACHE_SAVE_OUTCOME || undefined;
  const saveOutcome = cacheHit ? 'hit' : rawSaveOutcome;
  const receiptOutcome = env.OROT_PRODUCTION_RECEIPT_OUTCOME || undefined;
  let expectedRetainedKey;
  if (cacheHit && primaryKey) expectedRetainedKey = primaryKey;
  else if (saveOutcome === 'success' && primaryKey) expectedRetainedKey = primaryKey;
  return {
    currentRunId: env.GITHUB_RUN_ID || undefined,
    saveOutcome,
    receiptOutcome,
    expectedRetainedKey,
    appReusable: env.OROT_PRODUCTION_APP_REUSABLE || undefined,
    matchedKey: env.OROT_PRODUCTION_CACHE_MATCHED_KEY || undefined,
  };
}

/**
 * Re-query cache inventory briefly when a just-saved primary key is not yet visible
 * due to GitHub Actions REST API eventual consistency; still fails closed if absent.
 */
export async function inspectAndPlanWithConsistencyRetry({
  repository,
  token,
  apiUrl,
  fullInventory,
  context,
  maxRetries = 2,
  retryDelayMs = 2_000,
  inspectImpl = inspectLiveProductionCaches,
  sleepImpl = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  let consistencyRetries = 0;
  for (;;) {
    const snapshot = await inspectImpl({ repository, token, apiUrl, fullInventory });
    const plan = planProductionCacheRetention({
      expectedRepository: repository,
      inventory: snapshot.inventory,
      activeRuns: snapshot.activeRuns,
      currentRunId: context.currentRunId,
      saveOutcome: context.saveOutcome,
      receiptOutcome: context.receiptOutcome,
      expectedRetainedKey: context.expectedRetainedKey,
    });
    const shouldRetry =
      Boolean(context.expectedRetainedKey) &&
      plan.blocked === true &&
      CONSISTENCY_BLOCK_REASONS.has(plan.reason) &&
      consistencyRetries < maxRetries;
    if (!shouldRetry) return { snapshot, plan, consistencyRetries };
    consistencyRetries += 1;
    await sleepImpl(retryDelayMs);
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const token = env.GITHUB_TOKEN ?? '';
  const options = parseArgs(argv);
  const modeLabel = options.apply ? 'apply' : 'dry-run';
  try {
    const repository = env.GITHUB_REPOSITORY ?? '';
    const apiUrl = env.GITHUB_API_URL || 'https://api.github.com';
    const context = readWorkflowContext(env);
    const maxRetries = clampInt(env.OROT_PRODUCTION_RETENTION_CONSISTENCY_RETRIES, 2, 0, 5);
    const retryDelayMs = clampInt(
      env.OROT_PRODUCTION_RETENTION_CONSISTENCY_DELAY_MS,
      2_000,
      0,
      10_000,
    );
    const { snapshot, plan, consistencyRetries } = await inspectAndPlanWithConsistencyRetry({
      repository,
      token,
      apiUrl,
      fullInventory: options.fullInventory,
      context,
      maxRetries,
      retryDelayMs,
    });
    let applyResult = null;
    if (options.apply) {
      applyResult = isApplyAllowedInEnvironment(env)
        ? await applyProductionCacheRetention({
            expectedRepository: repository,
            snapshot,
            plan,
            token,
            apiUrl,
            currentRunId: context.currentRunId,
          })
        : emptyApplyResult(false, 'apply_disallowed_for_event_or_ref');
    }
    const meta = { consistencyRetries };
    const summary = buildCompactSummary(plan, context, snapshot, applyResult, meta);
    const logLine = redactSecrets(formatRetentionLogLine(plan, applyResult, meta), [token]);
    const jsonSummary = redactSecrets(JSON.stringify(summary), [token]);
    process.stdout.write(`${logLine}\n${jsonSummary}\n`);
    if (options.jsonOut) {
      const fullReport = redactSecrets(
        JSON.stringify(
          {
            ...summary,
            observedAt: new Date().toISOString(),
            repository,
            retained: plan.retained,
            evict: plan.evict,
            applyDetails: applyResult,
            nonConsumerActiveRuns: plan.nonConsumerActiveRuns,
            selfRuns: plan.selfRuns,
            prefixBreakdown: snapshot.prefixBreakdown,
            usage: snapshot.usage,
          },
          null,
          2,
        ) + '\n',
        [token],
      );
      mkdirSync(dirname(resolve(options.jsonOut)), { recursive: true });
      writeFileSync(resolve(options.jsonOut), fullReport, 'utf8');
    }
    if (applyResult?.hadError && !options.diagnosticOnly) {
      process.stderr.write(
        redactSecrets(
          `Production cache retention apply failed: ${applyResult.reason} (failed=${applyResult.failedIds.join(',')} remaining=${applyResult.remainingIds.join(',')})\n`,
          [token],
        ),
      );
      process.exitCode = 1;
    }
  } catch (error) {
    const safeMessage = redactSecrets(error?.message ?? String(error), [token]).replace(
      /\s+/g,
      ' ',
    );
    if (options.diagnosticOnly) {
      process.stdout.write(
        `IOS_PRODUCTION_CACHE_RETENTION mode=${modeLabel} deletion_authorized=false status=unavailable evict_count=0 reason=${JSON.stringify(safeMessage)}\n`,
      );
      return;
    }
    throw new Error(safeMessage);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const safeMessage = redactSecrets(error?.message ?? String(error), [
      process.env.GITHUB_TOKEN ?? '',
    ]);
    process.stderr.write(`${safeMessage}\n`);
    process.exitCode = 1;
  });
}
