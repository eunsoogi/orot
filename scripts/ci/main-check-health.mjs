import {
  createGithubFetcher,
  gitIsAncestor,
  readMainHealth,
  unavailable,
} from './main-run-history.mjs';

// Pushes and manual runs publish release evidence; the schedule covers surfaces no push selected.
const WORKFLOWS = Object.freeze({
  '.github/workflows/code-quality.yml': ['push', 'workflow_dispatch', 'schedule'],
});

/**
 * Report whether main's complete runs still support narrowing each named check.
 * A failure there is one that a narrowed pull request missed, so the check stays complete until a
 * later main commit passes it. Unknown history gives the same answer as a failure.
 */
export async function mainCheckHealth(
  checks,
  { env = process.env, fetchJson, isAncestor = gitIsAncestor } = {},
) {
  if (!fetchJson && !env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required');
  const readJson = fetchJson ?? createGithubFetcher(env.GITHUB_TOKEN);
  const described = checks.map((name) => ({ name, matches: (job) => job === name }));
  try {
    return await readMainHealth(WORKFLOWS, described, {
      repository: env.GITHUB_REPOSITORY,
      readJson,
      isAncestor,
    });
  } catch (error) {
    return Object.fromEntries(checks.map((check) => [check, unavailable(error.message)]));
  }
}
