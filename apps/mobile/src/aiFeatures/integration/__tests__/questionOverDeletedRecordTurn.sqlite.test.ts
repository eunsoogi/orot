import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { askAfter, restingOn } from '../testSupport/questionsInTurns';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { pairRows } from '../../../../test-support/pairRows';

jest.mock('../../../agent/execution/consentFingerprint', () => ({
  fingerprintConsentSnapshot: async (value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));
jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

// Each case opens the app over a real database, which takes long on a busy runner.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

const bases = Object.keys(restingOn) as (keyof typeof restingOn)[];

test.each([
  ...pairRows(
    fileTurnModels,
    bases.flatMap(basis =>
      (['nothing', 'stop', 'finish'] as const).map(
        change => [basis, change] as const,
      ),
    ),
  ).map(([kind, row]) => [kind, ...row] as const),
  ['on-device', 'an answer built on a document', 'stop'] as const,
])(
  'the requests to a model (%s) and a question over %s, deletion: %s',
  async (kind, basis, change) => {
    const { requests, ...seen } = await askAfter(kind, basis, change);
    const kept = change === 'nothing';
    expect(seen).toEqual({
      ...{ saved: 'saved', read: true, error: '' },
      ...{ sentQuestion: kept, remembered: kept },
    });
    expect(requests).toBeGreaterThan(1);
  },
);
