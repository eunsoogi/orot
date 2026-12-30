import {
  createGithubFetcher,
  gitIsAncestor,
  readMainHealth,
  unavailable,
} from './main-run-history.mjs';

export {
  createGithubFetcher,
  evaluateMainHostRecovery,
  gitIsAncestor,
  isTrustedMainHostRun,
} from './main-run-history.mjs';

const HOST_JOB_NAME = /^(?:(?:Test|Release) \/ )?Swift host regressions$/;
const HOST_CHECK = Object.freeze({ name: 'host', matches: (name) => HOST_JOB_NAME.test(name) });

// Only trusted main runs from workflows that execute the shipping Swift host suite
// may prove recovery or trigger automatic missed-failure restoration.
export const TRUSTED_HOST_WORKFLOWS = Object.freeze({
  '.github/workflows/unit-test.yml': Object.freeze(['push', 'schedule', 'workflow_dispatch']),
  // Only a person starts this one now. Results of its earlier scheduled runs still count.
  '.github/workflows/e2e-test.yml': Object.freeze(['schedule', 'workflow_dispatch']),
  '.github/workflows/release.yml': Object.freeze(['workflow_dispatch']),
});

/** Query trusted main workflow runs for Swift host outcomes and fail closed on missing auth or API errors. */
export async function checkMainHostRecovery({
  env = process.env,
  fetchJson,
  isAncestor = gitIsAncestor,
} = {}) {
  if (!fetchJson && !env.GITHUB_TOKEN) return unavailable('GITHUB_TOKEN is required');
  try {
    const health = await readMainHealth(TRUSTED_HOST_WORKFLOWS, [HOST_CHECK], {
      repository: env.GITHUB_REPOSITORY || 'eunsoogi/orot',
      readJson: fetchJson ?? createGithubFetcher(env.GITHUB_TOKEN),
      isAncestor,
    });
    return health.host;
  } catch (error) {
    return unavailable(error.message);
  }
}
