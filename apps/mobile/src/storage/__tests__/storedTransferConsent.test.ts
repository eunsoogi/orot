import { t } from '../../i18n';
import { inferenceConsentReceipts } from '../inferenceConsentStorage';
import { settingsConsentAuthority } from '../settingsConsentAuthority';
import { settingsConsentRepository } from '../settingsConsentRepository';
import { transferConsentStored } from '../storedTransferConsent';

jest.mock('../settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));

const grant = (recipient: string, authorityGeneration = 'current') => ({
  status: 'present',
  grant: { identity: { recipient, authorityGeneration } },
});
const absent = { status: 'absent' };
/** What one place of use has stored, beside the receipts of the meal photos. */
function given(stored: object, kind = 'active', receipts = false) {
  jest.mocked(settingsConsentAuthority).mockImplementation(
    slot =>
      ({
        reviewPresentationState: async () =>
          slot === 'conversation' ? { kind, generation: 'current' } : null,
      }) as never,
  );
  jest
    .mocked(settingsConsentRepository)
    .mockResolvedValue({ readReviewGrant: async () => stored } as never);
  jest.spyOn(inferenceConsentReceipts, 'any').mockResolvedValue(receipts);
}
afterEach(() => jest.restoreAllMocks());

test.each([
  ['an external model', grant('Synthetic service'), 'active', false, true],
  // An on-device model stores a consent only beside its literature search.
  [
    'a literature search beside an on-device model',
    grant(t('nextVisit.recipient.onDevice')),
    'active',
    false,
    true,
  ],
  ['meal photos alone', absent, 'active', true, true],
  ['nothing', absent, 'active', false, false],
  [
    'a consent of an earlier generation',
    grant('Synthetic service', 'earlier'),
    'active',
    false,
    false,
  ],
  ['a withdrawn consent', grant('Synthetic service'), 'revoked', false, false],
])('%s', async (_name, stored, kind, receipts, expected) => {
  given(stored, kind, receipts);
  expect(await transferConsentStored()).toBe(expected);
});

test('a consent that cannot be read is not reported as absent', async () => {
  given({ status: 'unreadable' });
  await expect(transferConsentStored()).rejects.toThrow();
});
