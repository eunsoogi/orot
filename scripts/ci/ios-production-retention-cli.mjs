import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCTION_CACHE_REF, planProductionCacheRetention } from './ios-production-retention.mjs';
import {
  formatRetentionLogLine,
  inspectLiveProductionCaches,
  redactSecrets,
} from './ios-production-retention-api.mjs';
import {
  applyProductionCacheRetention,
  emptyApplyResult,
} from './ios-production-retention-apply.mjs';

const FORBIDDEN_FLAGS = new Set(['--delete', '--execute']);
const UNSAFE_FLAG_ERROR =
  'Use safe default --dry-run or explicit --apply; arbitrary delete flags are rejected.';
const PR_EVENTS = new Set(['pull_request', 'pull_request_target']);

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

/** Block CI deletion on PRs, non-main refs, or fork repositories even if --apply is passed. */
export function isApplyAllowedInEnvironment(env) {
  if (env?.GITHUB_ACTIONS !== 'true') return true;
  return (
    env.GITHUB_REF === PRODUCTION_CACHE_REF &&
    !PR_EVENTS.has(env.GITHUB_EVENT_NAME ?? '') &&
    env.OROT_PRODUCTION_REPOSITORY_FORK !== 'true'
  );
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

function buildCompactSummary(plan, context, snapshot, applyResult) {
  return {
    mode: applyResult ? 'apply' : plan.mode,
    deletionAuthorized: applyResult ? applyResult.deletionAuthorized : plan.deletionAuthorized,
    blocked: plan.blocked,
    reason: plan.reason,
    retainedId: plan.retained?.id ?? null,
    retainedKey: plan.retained?.key ?? null,
    evictIds: plan.evictIds,
    outOfScopeCount: plan.outOfScopeCount,
    storage: plan.storage,
    blockingRuns: plan.blockingRuns,
    nonConsumerActiveRunCount: plan.nonConsumerActiveRuns.length,
    selfRunCount: plan.selfRuns.length,
    workflowContext: {
      cacheHit: context.saveOutcome === 'hit',
      saveOutcome: context.saveOutcome ?? null,
      receiptOutcome: context.receiptOutcome ?? null,
      appReusable: context.appReusable ?? null,
    },
    inventoryIncompleteReason: snapshot.inventory.incompleteReason ?? null,
    activeRunsIncompleteReason: snapshot.activeRuns.incompleteReason ?? null,
    ...(applyResult
      ? {
          apply: {
            applied: applyResult.applied,
            reason: applyResult.reason,
            deletedIds: applyResult.deletedIds,
            alreadyEvictedIds: applyResult.alreadyEvictedIds,
            failedIds: applyResult.failedIds,
            reclaimedBytes: applyResult.reclaimedBytes,
            hadError: applyResult.hadError,
          },
        }
      : {}),
  };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const token = env.GITHUB_TOKEN ?? '';
  const options = parseArgs(argv);
  const modeLabel = options.apply ? 'apply' : 'dry-run';
  try {
    const repository = env.GITHUB_REPOSITORY ?? '';
    const apiUrl = env.GITHUB_API_URL || 'https://api.github.com';
    const context = readWorkflowContext(env);
    const snapshot = await inspectLiveProductionCaches({
      repository,
      token,
      apiUrl,
      fullInventory: options.fullInventory,
    });
    const plan = planProductionCacheRetention({
      expectedRepository: repository,
      inventory: snapshot.inventory,
      activeRuns: snapshot.activeRuns,
      currentRunId: context.currentRunId,
      saveOutcome: context.saveOutcome,
      receiptOutcome: context.receiptOutcome,
      expectedRetainedKey: context.expectedRetainedKey,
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
          })
        : emptyApplyResult(false, 'apply_disallowed_for_event_or_ref');
    }
    const summary = buildCompactSummary(plan, context, snapshot, applyResult);
    const logLine = redactSecrets(formatRetentionLogLine(plan, applyResult), [token]);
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
          `Production cache retention apply failed: ${applyResult.reason} (failed=${applyResult.failedIds.join(',')})\n`,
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
