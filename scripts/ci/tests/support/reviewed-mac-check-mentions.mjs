// Words in Mac check tools that look like an excluded file or directory, reviewed one by one. `users`
// are the tools that do run or read the excluded files. They serve Linux jobs only, and the guard test
// proves that neither Mac check reaches them. Every other word is unrelated, such as a log name.

export const GUARDS = {
  'scripts/ci/tests/': {
    pattern: /(?<![\w-]|scripts\/)tests(?![\w-])/i,
    directory: 'scripts/ci/tests/',
    users: [
      '.github/workflows/ios-candidate.yml',
      'scripts/ci/audit-policy-inputs.mjs',
      'scripts/ci/policy-test-inputs.mjs',
      'scripts/ci/run-policy-tests.mjs',
    ],
    reviewed: {
      // `tests` is the stage name that run-ios-stage.mjs looks up; `tests.log` is an uploaded log.
      '.github/actions/ios-test-cohort-run/action.yml': [
        'tests',
        'artifacts/ios-cohort/tests.log',
        'tests.log',
      ],
      '.github/actions/ios-unfinished-evidence/action.yml': ['tests.log'],
      '.github/workflows/ios-candidate.yml': ['scripts/ci/tests/ios-test-inventory.test.mjs'],
      '.github/workflows/ios-focused.yml': ['tests', 'tests.log'],
      '.github/workflows/ios-oauth-execution.yml': ['artifacts/ios-oauth/products/tests.log'],
      '.github/workflows/version-pr.yml': ['scripts/version/tests/*.test.mjs'],
      'scripts/ci/audit-policy-inputs.mjs': ['tests;'],
      'scripts/ci/check-scope.mjs': ['tests'],
      'scripts/ci/code-size.mjs': [
        '/(?:^|\\/)(?:tests?|Tests|__tests__|__mocks__|__fixtures__|fixtures|testSupport|test-support|e2e|\\w+Tests|OrotTestSupport)\\//',
        '(tests)',
      ],
      'scripts/ci/duplication-policy.mjs': [
        '/^(?:apps\\/mobile\\/src|packages)\\/(?:.*\\/)?(?:tests?|Tests)\\//',
      ],
      'scripts/ci/ios-e2e-selection-report.mjs': ['tests'],
      'scripts/ci/ios-simulator-biometric-control.mjs': ['tests.log'],
      'scripts/ci/ios-simulator-stop-record.mjs': ['tests'],
      'scripts/ci/ios-test-results.mjs': ['tests'],
      'scripts/ci/ios-test-run-timing.mjs': ['tests|^Build'],
      'scripts/ci/ios-test-ui-preparation-runner.mjs': ['tests'],
      'scripts/ci/lib/iosTestRunner.mjs': ['tests'],
      'scripts/ci/mac-check-exclusions.mjs': ['scripts/ci/tests/'],
      'scripts/ci/main-check-health.mjs': ['tests'],
      'scripts/ci/medical-document-security-validation.mjs': ['tests'],
      // These are mobile inventory fields and diagnostic text, not the policy test directory.
      'scripts/ci/mobile-selected-commands.mjs': ['tests:'],
      'scripts/ci/mobile-selected-dispatch.mjs': ['tests', 'tests'],
      'scripts/ci/mobile-selection-plan.mjs': ['tests'],
      'scripts/ci/mobile-test-map-collector.mjs': ['tests='],
      'scripts/ci/oauth-test-products.mjs': ['tests.log'],
      'scripts/ci/policy-test-inputs.mjs': [
        'scripts/ci/tests',
        'scripts/release/tests',
        'scripts/quality/tests',
      ],
      'scripts/ci/prepare-ios-test-ui.mjs': ['tests'],
      'scripts/ci/production-ui-runner.mjs': ['tests'],
      'scripts/ci/require-jest-summary.mjs': [
        '/^Tests:\\s*([^\\r\\n]+)$/gm',
        'tests',
        'tests',
        'tests',
      ],
      'scripts/ci/run-ios-focused-tests.sh': [
        '"$directory/tests.log"',
        '"$directory/tests.log"',
        '"$directory/tests.log"',
      ],
      'scripts/ci/run-ios-test-cohort.mjs': ['tests.log', 'tests', 'tests.log'],
      'scripts/ci/run-mobile-selection.mjs': ['tests:', 'tests:'],
      'scripts/ci/run-mobile-shadow-pilot.mjs': ['Tests'],
      'scripts/ci/run-policy-tests.mjs': ['tests', 'tests:', 'tests'],
      'scripts/tests/native-swift-regressions-host.sh': [
        '"$orot_host_root/Tests/NativeSwiftRegressionsTests"',
        '"$orot_host_root/Tests/NativeSwiftRegressionsTests/"',
        '"$orot_host_root/Tests/NativeSwiftRegressionsTests/"',
      ],
    },
  },
  'scripts/ci/reviewed-model-location-checks.mjs': {
    pattern: /reviewed-(?![a-z])|reviewed-model|model-location-checks/,
    users: [],
    reviewed: {
      'scripts/ci/mac-check-exclusions.mjs': ['scripts/ci/reviewed-model-location-checks.mjs'],
    },
  },
  'scripts/ci/reviewed-screen-observers.mjs': {
    pattern: /reviewed-(?![a-z])|reviewed-screen|screen-observers/,
    users: [],
    reviewed: {
      'scripts/ci/mac-check-exclusions.mjs': ['scripts/ci/reviewed-screen-observers.mjs'],
    },
  },
  'scripts/ci/mobile-direct-reader-inventory.mjs': {
    pattern: /mobile-direct-(?!reader-discovery)|reader-inventory/,
    users: [
      'scripts/ci/mobile-selected-commands.mjs',
      'scripts/ci/mobile-selection-inputs.mjs',
      'scripts/ci/run-mobile-selection.mjs',
      'scripts/ci/run-mobile-shadow-pilot.mjs',
    ],
    reviewed: {
      'scripts/ci/mac-check-exclusions.mjs': ['scripts/ci/mobile-direct-reader-inventory.mjs'],
      // The selected-lane commands read the mobile inventory only on Linux; the graph guard
      // checks that the Mac checks never reach these users.
      'scripts/ci/mobile-selected-commands.mjs': ['./mobile-direct-reader-inventory.mjs'],
      'scripts/ci/mobile-selection-inputs.mjs': ['./mobile-direct-reader-inventory.mjs'],
      'scripts/ci/run-mobile-selection.mjs': ['./mobile-direct-reader-inventory.mjs'],
      'scripts/ci/run-mobile-shadow-pilot.mjs': ['./mobile-direct-reader-inventory.mjs'],
    },
  },
};

// A tool that lists or joins one of the directories around the exclusions could load any of them.
export const ENCLOSING = {
  pattern: /(?<![\w-])(?:scripts|(?:scripts|\.\.)\/ci)(?!\/?[\w.@-]*[\w@-])/,
  reviewed: {
    'scripts/ci/changed-paths-select.mjs': ['scripts/ci/', 'scripts/'],
    'scripts/ci/check-scope.mjs': ['scripts/'],
    'scripts/ci/ios-test-run-source-inventory.mjs': ['scripts/ci'],
    'scripts/ci/mac-check-exclusions.mjs': ['scripts/ci/'],
    'scripts/ci/mobile-change-inputs.mjs': [
      '/^scripts\\/jest\\//',
      '/^scripts\\/ci\\/(mobile-(test-map|shadow-|direct-reader)|run-mobile-shadow-pilot)/',
    ],
    'scripts/ci/mobile-selection-inputs.mjs': ['/^(?:apps\\/mobile|packages|scripts)\\//'],
    'scripts/ci/repository-files.mjs': [
      '/(?:^|\\/)package\\.json$|^scripts\\/nutrition-reference\\/|^apps\\/mobile\\/ios\\/.+\\.(?:m|mm|h|pbxproj|xcscheme)$/',
    ],
    'scripts/ci/script-closure.mjs': [
      '/(?:^|[\\s\'"`/=(])((?:apps|packages|scripts|vendor)\\/[\\w@.+-]+(?:\\/[\\w@.+-]+)*\\.[A-Za-z]+)(?=$|[\\s\'"`)\\],;])/gm',
    ],
  },
};
