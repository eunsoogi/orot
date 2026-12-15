// Resolve the active generation lazily. Importing the harness here would
// initialize the storage dependency while its mock is still being evaluated.
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').localStorageMock(() =>
    jest
      .requireActual<typeof import('./healthSummaryGenerationHarness')>(
        './healthSummaryGenerationHarness',
      )
      .currentHarnessRecords(),
  ),
);
export {};
