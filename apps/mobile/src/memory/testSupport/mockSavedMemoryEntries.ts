import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import './mockLookupStorage';

/** The entry points of saved memories, loaded in a test as the app does. */
function mockEntry(path: string) {
  return require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    path,
    { timers: true },
  );
}
jest.mock('../unifiedSavedMemories', () =>
  mockEntry('src/memory/unifiedSavedMemories'),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  mockEntry('src/memory/openSavedGeneratedReportReferences'),
);
jest.mock('../../generatedReports/readers', () =>
  mockEntry('src/generatedReports/readers'),
);
