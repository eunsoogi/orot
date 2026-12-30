// Run Simulator commands and remember when one last succeeded in this hosted job. Each step is its own process, so the
// times are kept beside the stage record.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readStages } from './ios-job-stages.mjs';

const commandsPath = (env) =>
  env.OROT_JOB_STAGES ? join(dirname(env.OROT_JOB_STAGES), 'simulator-commands.jsonl') : null;

/** A diagnostic must not change the result of the command that it describes. */
export function recordSimulatorCommand(args, env = process.env) {
  const path = commandsPath(env);
  if (!path) return;
  try {
    appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), arguments: args }) + '\n');
  } catch (error) {
    console.error('IOS_SIMULATOR_COMMAND_RECORD unavailable ' + (error.code ?? 'unknown'));
  }
}

export function readSimulatorCommands(env = process.env) {
  const path = commandsPath(env);
  return path ? readStages(path) : [];
}

/** Preserve command failures and stdout while reporting each public simctl operation separately on stderr. */
export function runIosSimulatorCommand(args, options = {}) {
  const started = performance.now();
  const operation = { operation: 'simctl', arguments: args, timestamp: new Date().toISOString() };
  console.error(JSON.stringify({ ...operation, phase: 'started' }));
  let failure;
  try {
    return execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', ...options });
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    console.error(
      JSON.stringify({
        ...operation,
        phase: 'finished',
        timestamp: new Date().toISOString(),
        elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
        status: failure ? (failure.status ?? null) : 0,
        signal: failure?.signal ?? null,
        errorCode: failure?.code ?? null,
      }),
    );
    if (!failure) recordSimulatorCommand(args);
  }
}
