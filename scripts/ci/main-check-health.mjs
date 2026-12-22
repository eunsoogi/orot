import {
  createGithubFetcher,
  gitIsAncestor,
  readMainHealth,
  unavailable,
} from './main-run-history.mjs';

// Pushes and manual runs publish release evidence; the schedule covers surfaces no push selected.
const EVENTS = Object.freeze(['push', 'workflow_dispatch', 'schedule']);
export const COMPLETE_CHECK_WORKFLOWS = Object.freeze({
  '.github/workflows/code-quality.yml': EVENTS,
  '.github/workflows/policy-check.yml': EVENTS,
});
const POLICY_CHECK = 'CI, release, and quality gate tests';
const INPUT_AUDIT = 'Policy test input audit';

const workflowFor = (check) =>
  check === POLICY_CHECK || check === INPUT_AUDIT ? 'policy-check.yml' : 'code-quality.yml';

const describe = (name) => ({
  name,
  matches: (job) => job === name,
  gate: name === INPUT_AUDIT ? POLICY_CHECK : undefined,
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
  // The audit proves the policy catalogue, so its failure also widens the policy tests.
  const wanted = checks.includes(POLICY_CHECK) ? [...checks, INPUT_AUDIT] : checks;
  const files = [...new Set(wanted.map(workflowFor))];
  const health = Object.assign(
    {},
    ...(await Promise.all(
      files.map(async (file) => {
        const own = wanted.filter((check) => workflowFor(check) === file);
        try {
          const path = `.github/workflows/${file}`;
          return await readMainHealth(
            { [path]: COMPLETE_CHECK_WORKFLOWS[path] },
            own.map(describe),
            { repository: env.GITHUB_REPOSITORY, readJson, isAncestor },
          );
        } catch (error) {
          return Object.fromEntries(own.map((check) => [check, unavailable(error.message)]));
        }
      }),
    )),
  );
  if (health[POLICY_CHECK]?.healthy && !health[INPUT_AUDIT].healthy)
    health[POLICY_CHECK] = {
      ...health[INPUT_AUDIT],
      reason: `input-audit-${health[INPUT_AUDIT].reason}`,
    };
  return Object.fromEntries(checks.map((check) => [check, health[check]]));
}
