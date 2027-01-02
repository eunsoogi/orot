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

// The daily native integration run is release evidence, but not a PR branch-protection check.
export const INTEGRATION_TEST_WORKFLOW_PATH = '.github/workflows/integration-test.yml';

// UI and end-to-end runs are development evidence only, so their workflow must stay off this list.
export const TRUSTED_CI_WORKFLOW_PATHS = [
  ...Object.keys(REQUIRED_CI_JOBS_BY_WORKFLOW),
  INTEGRATION_TEST_WORKFLOW_PATH,
];

// Integration Test starts by its daily schedule or by hand; a push or pull request never starts it.
export function isAcceptedCiWorkflowEvent(path, event) {
  if (!TRUSTED_CI_WORKFLOW_PATHS.includes(path)) return false;
  if (path === INTEGRATION_TEST_WORKFLOW_PATH)
    return event === 'schedule' || event === 'workflow_dispatch';
  return event === 'push' || event === 'workflow_dispatch';
}

export const REQUIRED_CI_JOBS = Object.values(REQUIRED_CI_JOBS_BY_WORKFLOW).flat();
export const REQUIRED_CI_JOB_WORKFLOW_PATH = Object.fromEntries(
  Object.entries(REQUIRED_CI_JOBS_BY_WORKFLOW).flatMap(([path, jobs]) =>
    jobs.map((name) => [name, path]),
  ),
);
