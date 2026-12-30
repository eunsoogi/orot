import '../../../../test-support/mocks/memoryDatabase';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { runExternalVisit } from '../testSupport/externalVisitRun';
import { daily, pattern, possibility } from '../testSupport/externalReportRuns';
import { externalProviders } from '../testSupport/externalProviderAdapters';
import { pairRows } from '../../../../test-support/pairRows';

connectResponsesAccount();
let network: jest.SpyInstance;
beforeEach(() => {
  network = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

const sizes = ['short', 'dense'] as const;
const cases = pairRows(externalProviders, sizes);

test.each(cases)(
  'Daily Summary with %s: a %s day is reported, saved and reopened',
  async (vendor, size) => {
    expect(await daily(vendor, size)).toBe(1);
  },
);

test.each(cases)(
  'Visit Questions with %s: a %s period is read, saved and reopened',
  async (vendor, size) => {
    expect(await runExternalVisit(vendor, size)).toBe(2);
  },
);

test.each(cases)(
  'Disease Possibility with %s: a %s memory is read, saved and reopened',
  async (vendor, size) => {
    expect(await possibility(vendor, size)).toBe(2);
  },
);

test.each(cases)(
  'Health Pattern with %s: a %s period is compared, saved and reopened',
  async (vendor, size) => {
    expect(await pattern(vendor, size)).toBe(1);
  },
);
