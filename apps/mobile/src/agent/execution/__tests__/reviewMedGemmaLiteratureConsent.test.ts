import { createConsentAuthority } from '../consentAuthority';
import {
  prepareNativeMedGemmaLiteratureConsent,
  reviewMedGemmaLiteratureConsent,
} from '../reviewMedGemmaLiteratureConsent';
import { beginConsentReset, finishConsentReset } from '../consentRevision';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../../storage/settingsConsentRepository';

jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));

function fixture() {
  let stored: unknown = null;
  const authority = createConsentAuthority(
    {
      read: async () => stored,
      write: async value => {
        stored = value;
      },
    },
    () => 'a'.repeat(64),
  );
  jest.mocked(settingsConsentAuthority).mockReturnValue(authority);
  const grants = {
    stage: jest.fn(async () => {}),
    activateJointScopes: jest.fn(async (_entries, current: () => boolean) => {
      if (!current()) throw new Error('Scene retired');
    }),
    cancel: jest.fn(async () => {}),
  };
  jest
    .mocked(settingsConsentRepository)
    .mockResolvedValue(
      grants as unknown as Awaited<
        ReturnType<typeof settingsConsentRepository>
      >,
    );
  const controller = new AbortController();
  let retire = () => {};
  const scene = {
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
    subscribeInvalidation(listener: () => void) {
      retire = listener;
      return () => {};
    },
  };
  return { scene, authority, grants, controller, retire: () => retire() };
}

beforeEach(() => jest.clearAllMocks());

test('one affirmative live review writes only the distinct literature grant', async () => {
  const f = fixture();
  const confirm = jest.fn(async () => true);
  await expect(reviewMedGemmaLiteratureConsent(f.scene, confirm)).resolves.toBe(
    true,
  );
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ recipient: 'Europe PMC' }),
    expect.any(AbortSignal),
  );
  expect(settingsConsentAuthority).toHaveBeenCalledTimes(1);
  expect(settingsConsentAuthority).toHaveBeenCalledWith('medgemma-literature');
  expect(f.grants.stage).toHaveBeenCalledTimes(1);
  expect(f.grants.stage).toHaveBeenCalledWith(
    'medgemma-literature',
    `${'a'.repeat(64)}-medical-search`,
    expect.objectContaining({
      identity: expect.objectContaining({
        credentialEpoch: 'medgemma-native-typed-literature-v1',
      }),
      permissions: [
        expect.objectContaining({ purpose: 'public_medical_search' }),
      ],
    }),
    'medical-search',
  );
  expect(f.grants.activateJointScopes).toHaveBeenCalledTimes(1);
  await expect(f.authority.current()).resolves.toMatchObject({
    status: 'active',
  });
});

test('decline or replacement while confirming never obtains a writable store', async () => {
  const f = fixture();
  await expect(
    reviewMedGemmaLiteratureConsent(f.scene, async () => false),
  ).resolves.toBe(false);
  await expect(
    reviewMedGemmaLiteratureConsent(f.scene, async () => {
      f.retire();
      return true;
    }),
  ).resolves.toBe(false);
  expect(settingsConsentRepository).not.toHaveBeenCalled();
  expect(f.grants.stage).not.toHaveBeenCalled();
});

test('replacement after staged SQL activation cannot publish an active generation', async () => {
  const f = fixture();
  f.grants.activateJointScopes.mockImplementationOnce(async () => f.retire());
  await expect(
    reviewMedGemmaLiteratureConsent(f.scene, async () => true),
  ).resolves.toBe(false);
  expect(f.grants.stage).toHaveBeenCalledTimes(1);
  await expect(f.authority.current()).resolves.toBeNull();
});

test('an armed native review spends its receipt and writes the one scoped grant', async () => {
  const f = fixture();
  const accept = prepareNativeMedGemmaLiteratureConsent();
  const receipt = {
    claim: jest.fn(() => f.scene.isCurrent),
    finish: jest.fn(),
  };
  await expect(accept(receipt)).resolves.toBe(true);
  await expect(accept(receipt)).resolves.toBe(false);
  expect(receipt.claim).toHaveBeenCalledTimes(1);
  expect(receipt.finish).toHaveBeenCalledTimes(1);
  expect(f.grants.activateJointScopes).toHaveBeenCalledWith(
    [
      {
        slot: 'medgemma-literature',
        token: expect.any(String),
        domain: 'medical-search',
      },
    ],
    expect.any(Function),
    true,
  );
});

test('clearing permissions during the native sheet invalidates that review', async () => {
  const f = fixture();
  const accept = prepareNativeMedGemmaLiteratureConsent();
  beginConsentReset();
  finishConsentReset();
  const receipt = {
    claim: jest.fn(() => f.scene.isCurrent),
    finish: jest.fn(),
  };
  await expect(accept(receipt)).resolves.toBe(false);
  expect(receipt.claim).not.toHaveBeenCalled();
  expect(receipt.finish).toHaveBeenCalledTimes(1);
  expect(settingsConsentRepository).not.toHaveBeenCalled();
});
