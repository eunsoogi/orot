import './mockEmptyCalendar';

/** The app's own local data over a synthetic database, for tests that ask the
 * lookup tools. Import this before anything that opens local data. */
jest.mock('../../aiFeatures/integration/localData', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/aiFeatures/integration/localData',
  ),
);
jest.mock('../../aiFeatures/integration/conversationLocalAccess', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/aiFeatures/integration/conversationLocalAccess',
  ),
);
