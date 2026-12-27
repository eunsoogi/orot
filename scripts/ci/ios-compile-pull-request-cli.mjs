import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOSITORY, SHA, posInt } from './ios-compile-proof.mjs';
import {
  actionsReader,
  awaitPullRequestCompile,
  hasUnfinishedRun,
  lookUpPullRequest,
  pullRequestContext,
  pullRequestReusePolicy,
} from './ios-compile-pull-request.mjs';

/** Name the accepted commit, run and attempt in the log, the job summary and the required check. */
function reportAccepted(env, decision, key) {
  const { source, runId, attempt, reason } = decision;
  const accepted = `commit=${source} run=${runId} attempt=${attempt}`;
  console.log(`iOS compile decision=reuse reason=${reason} ${accepted} fingerprint=${key}`);
  if (env.GITHUB_STEP_SUMMARY) {
    const url = `https://github.com/${REPOSITORY}/actions/runs/${runId}/attempts/${attempt}`;
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `### iOS compile reused\n\nThis commit has the same compile inputs as commit \`${source}\`, ` +
        `compiled in [run ${runId}, attempt ${attempt}](${url}).\n\nFingerprint: \`${key}\`\n`,
    );
  }
  return accepted;
}

const reportBuild = (reason) => console.log(`iOS compile decision=build reason=${reason}`);

/**
 * Apply same-pull-request reuse to a completed selection and return the extra job outputs.
 * Only a selection that found changed native inputs can be reused; an uncertain one compiles.
 */
export async function reusePullRequestCompile(env, payload, selection, options) {
  const uncertain = selection.reason === 'native-inputs-changed' ? undefined : selection.reason;
  const { context, decision, runs } = await lookUpPullRequest(env, payload, {
    ...options,
    uncertain,
  });
  // The fingerprint is recorded even when reuse is off, because the compile itself is still real.
  const outputs = { fingerprint: context.key ?? '' };
  if (!selection.compile) {
    // Without a list an outdated compile may still exist, and stopping nothing is harmless.
    outputs.supersede = runs ? hasUnfinishedRun(runs) : true;
    return outputs;
  }
  if (decision.reuse) {
    outputs.accepted = reportAccepted(env, decision, context.key);
    outputs.supersede = hasUnfinishedRun(runs, decision.runId);
    selection.compile = false;
    selection.reason = decision.reason;
  } else if (decision.awaited) {
    const { runId, attempt, source } = decision.awaited;
    console.log(`iOS compile decision=wait run=${runId} attempt=${attempt} commit=${source}`);
    Object.assign(outputs, {
      awaited_run: runId,
      awaited_attempt: attempt,
      awaited_commit: source,
    });
  } else {
    reportBuild(decision.reason);
  }
  return outputs;
}

/** Wait for the compile that the selection step named; anything but its success compiles. */
export async function awaitCommand(env, payload, options = {}) {
  const awaited = {
    runId: Number(env.AWAITED_RUN),
    attempt: Number(env.AWAITED_ATTEMPT),
    source: env.AWAITED_COMMIT,
  };
  const context = pullRequestContext(env, payload, options);
  const refused = context.reason ?? pullRequestReusePolicy(env);
  const valid = posInt(awaited.runId) && posInt(awaited.attempt) && SHA.test(awaited.source ?? '');
  if (refused || !valid) {
    reportBuild(refused ?? 'invalid-awaited-compile');
    return { compile: true };
  }
  const { read = actionsReader(env), ...timing } = options;
  const decision = await awaitPullRequestCompile(context, awaited, read, timing);
  if (decision.reuse !== true) {
    reportBuild(decision.reason);
    return { compile: true };
  }
  return { compile: false, accepted: reportAccepted(env, decision, context.key) };
}

async function main() {
  const { env } = process;
  const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  let outputs;
  if (process.argv[2] === 'await') outputs = await awaitCommand(env, payload);
  else if (process.argv[2] === 'compiled') {
    // An unreadable checkout leaves the compile valid but without evidence for later pushes.
    const context = pullRequestContext(env, payload);
    console.log(`iOS compiled inputs merge=${context.merge} fingerprint=${context.key ?? 'none'}`);
    outputs = { fingerprint: context.key ?? '' };
  } else throw new Error('Usage: ios-compile-pull-request-cli.mjs <await|compiled>');
  for (const [name, value] of Object.entries(outputs))
    appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`iOS compile reuse failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
