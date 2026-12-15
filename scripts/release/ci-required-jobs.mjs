// Keep every protected check tied to the workflow path that is allowed to prove it.
export const REQUIRED_CI_JOBS_BY_WORKFLOW = {
  '.github/workflows/code-quality.yml': [
    'Maintained file inventory',
    'Lint / JavaScript',
    'Lint / TypeScript',
    'Lint / Swift',
    'Lint / Objective-C',
    'Lint / Shell',
    'Lint / Ruby',
    'Lint / YAML',
    'Lint / JSON',
    'Lint / XML',
    'Lint / Properties',
    'Source LOC policy',
    'Format check',
    'duplication / Duplication report',
  ],
  '.github/workflows/unit-test.yml': ['TypeScript typecheck', 'Unit and component tests'],
  '.github/workflows/policy-check.yml': ['CI, release, and quality gate tests'],
  '.github/workflows/ios-compile.yml': ['iOS app compile'],
};

// Nightly E2E remains trusted release evidence, but its results are no longer PR branch-protection checks.
export const TRUSTED_CI_WORKFLOW_PATHS = [
  ...Object.keys(REQUIRED_CI_JOBS_BY_WORKFLOW),
  '.github/workflows/e2e-test.yml',
];

// Only the daily main schedule can provide full E2E evidence for a release target.
export function isAcceptedCiWorkflowEvent(path, event) {
  if (!TRUSTED_CI_WORKFLOW_PATHS.includes(path)) return false;
  if (path === '.github/workflows/e2e-test.yml') return event === 'schedule';
  return event === 'push' || event === 'workflow_dispatch';
}

export const REQUIRED_CI_JOBS = Object.values(REQUIRED_CI_JOBS_BY_WORKFLOW).flat();
export const REQUIRED_CI_JOB_WORKFLOW_PATH = Object.fromEntries(
  Object.entries(REQUIRED_CI_JOBS_BY_WORKFLOW).flatMap(([path, jobs]) =>
    jobs.map((name) => [name, path]),
  ),
);
