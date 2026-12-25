import { prepareMedicalDocumentPhotoAppearance } from '../medicalDocumentPhotoAppearanceFixture';

const mockWriteMark = jest.fn(async () => {});
const mockWriteCalendarMark = jest.fn(async () => {});
jest.mock('../../src/onboarding/recordSyncOnboardingPort', () => ({
  recordSyncOnboardingPort: {
    writeMark: mockWriteMark,
    writeCalendarMark: mockWriteCalendarMark,
  },
}));

const settings = {
  OROT_TEST_PROFILE: 'core',
  OROT_E2E_PROBE: 'medical-document-import',
  OROT_TEST_ASSISTANT_APPEARANCE: 'synthetic',
};
const store = { load: jest.fn(), save: jest.fn() };
const markOnboarded = jest.fn(async () => {});
beforeEach(() => jest.resetAllMocks());

test('requires the complete explicit test-entry opt-in', async () => {
  for (const key of Object.keys(settings)) {
    await prepareMedicalDocumentPhotoAppearance(
      { ...settings, [key]: undefined },
      store,
      markOnboarded,
    );
  }
  expect(store.load).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
  expect(markOnboarded).not.toHaveBeenCalled();
});

test('preserves an existing persisted choice', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: 'Saved' });
  await prepareMedicalDocumentPhotoAppearance(settings, store, markOnboarded);
  expect(store.save).not.toHaveBeenCalled();
});

test('commits the synthetic prerequisite when unconfigured', async () => {
  store.load.mockResolvedValue(null);
  await prepareMedicalDocumentPhotoAppearance(settings, store, markOnboarded);
  expect(store.save).toHaveBeenCalledWith({ avatar: 'neutral', name: null });
  // The seeded user skips first-run Record Sync like an onboarded user.
  expect(markOnboarded).toHaveBeenCalledTimes(1);
});

test('marks both first-run sync steps, so neither covers the app', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: 'Saved' });
  await prepareMedicalDocumentPhotoAppearance(settings, store);
  expect(mockWriteMark).toHaveBeenCalledWith('completed');
  expect(mockWriteCalendarMark).toHaveBeenCalledWith('completed');
});

test('propagates storage failure rather than admitting the app', async () => {
  store.load.mockRejectedValue(new Error('locked'));
  await expect(
    prepareMedicalDocumentPhotoAppearance(settings, store, markOnboarded),
  ).rejects.toThrow('locked');
  expect(store.save).not.toHaveBeenCalled();
  store.load.mockResolvedValue(null);
  store.save.mockRejectedValue(new Error('write'));
  await expect(
    prepareMedicalDocumentPhotoAppearance(settings, store, markOnboarded),
  ).rejects.toThrow('write');
  expect(markOnboarded).not.toHaveBeenCalled();
});

test('seeds the explicitly opted-in Duo evidence journey only', async () => {
  const evidence = {
    OROT_TEST_SCENARIO: 'ai-feature-visit-questions',
    OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE: 'synthetic',
    OROT_TEST_ASSISTANT_APPEARANCE: 'synthetic',
  };
  for (const key of Object.keys(evidence)) {
    await prepareMedicalDocumentPhotoAppearance(
      { ...evidence, [key]: undefined },
      store,
      markOnboarded,
    );
  }
  expect(store.load).not.toHaveBeenCalled();
  store.load.mockResolvedValue(null);
  await prepareMedicalDocumentPhotoAppearance(evidence, store, markOnboarded);
  expect(store.save).toHaveBeenCalledWith({ avatar: 'neutral', name: null });
});
