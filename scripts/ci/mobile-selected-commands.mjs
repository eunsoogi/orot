import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listMobileTestFiles } from './mobile-direct-reader-inventory.mjs';
import {
  fullCoverageComplete,
  selectedDispatchProblems,
  selectedLaneReceipt,
  selectedLaneTests,
} from './mobile-selected-dispatch.mjs';

/**
 * A retry of failed jobs leaves the artifact of the earlier attempt behind. The newest one of a lane
 * belongs to its last job, and the caller requires that every last job passed.
 */
export function latestLaneArtifacts(names, runId) {
  const latest = new Map();
  for (const name of names) {
    const [, lane, run, attempt] = /^ci-unit-component-(mobile-\d+)-(\d+)-(\d+)$/.exec(name) ?? [];
    if (!lane || run !== runId) throw new Error(`unexpected selected lane artifact ${name}`);
    if (!(latest.get(lane)?.attempt >= Number(attempt)))
      latest.set(lane, { name, attempt: Number(attempt) });
  }
  return [...latest.values()].map(({ name }) => name);
}

export const identityFor = (env) => ({
  revision: env.GITHUB_SHA,
  runId: env.GITHUB_RUN_ID,
  attempt: env.GITHUB_RUN_ATTEMPT,
});
/** Use the command owner's artifact IO and reporting for both planner and selected lanes. */
export function createSelectedCommands({ ROOT, readJson, writeJson, report, readLanes }) {
  const selectedInput = (env, path) => ({
    ...identityFor(env),
    plan: readJson(path),
    tests: listMobileTestFiles(ROOT),
  });

  function list(env, [path, lane]) {
    const selected = selectedLaneTests(selectedInput(env, path), lane);
    process.stdout.write(selected.map((test) => `${resolve(ROOT, test)}\n`).join(''));
  }

  /** Record only a complete raw Jest execution, before the raw report is removed. */
  function receipt(env, [path, lane, rawPath, sanitizedPath, output]) {
    const input = selectedInput(env, path);
    const planned = selectedLaneTests(input, lane);
    const raw = readJson(rawPath);
    if (
      raw.success !== true ||
      raw.numTotalTestSuites !== planned.length ||
      raw.numPassedTestSuites !== planned.length ||
      raw.testResults?.length !== planned.length
    )
      throw new Error('selected raw Jest result does not match its lane');
    writeJson(output, selectedLaneReceipt(input, lane, readJson(sanitizedPath)));
  }

  function verify(env, [planPath, lanes]) {
    const input = selectedInput(env, planPath);
    // The download step places each artifact in a directory with its name.
    const artifacts = latestLaneArtifacts(readdirSync(lanes), input.runId).map((name) => ({
      name,
      receipt: readJson(join(lanes, name, 'selected-lane.json')),
      results: readJson(join(lanes, name, 'jest-sanitized.json')),
    }));
    const problems = selectedDispatchProblems({ ...input, artifacts });
    if (problems.length)
      throw new Error(`Selected mobile tests: ${problems.slice(0, 20).join('; ')}`);
    report(env, [
      `Every mobile test has a verified disposition: ${JSON.stringify(input.plan.counts)}`,
    ]);
  }

  function fullEvidence(env, [lanes]) {
    if (
      !fullCoverageComplete(
        env.MOBILE_MODE,
        listMobileTestFiles(ROOT),
        readLanes(lanes, 'jest-sanitized.json'),
      )
    )
      throw new Error('not a complete authoritative full mobile run');
  }

  return { list, receipt, verify, 'full-evidence': fullEvidence };
}
