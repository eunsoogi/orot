import { sha256 } from '../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { classifyDay, dayModel } from '../../diet/classifyDayPhotos';
import {
  dayPhotoScope,
  mealMenuRecognitionConsentScope,
  createMealMenuRecognitionConsent,
} from '../../diet/mealMenuRecognitionConsent';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';

export async function verifyDietDecisionsSelection(
  mount: () => Promise<{ unmount(): Promise<void> }>,
) {
  const credentials = jest
    .spyOn(voiceSettingsStore, 'classificationCredentials')
    .mockResolvedValue('synthetic-key-never-sent');
  const account = jest
    .spyOn(voiceSettingsStore, 'accountStatus')
    .mockResolvedValue({ connected: false, revision: 42 });
  jest
    .spyOn(voiceSettingsStore, 'accountRevisionMatches')
    .mockImplementation(revision => revision === 42);
  jest
    .spyOn(voiceSettingsStore, 'consentAccountEpoch')
    .mockResolvedValue('a'.repeat(64));
  const discover = jest
    .spyOn(voiceSettingsStore, 'discoverModels')
    .mockResolvedValue({
      ids: ['gpt-6-luna'],
      revision: 42,
    });
  const post = jest.fn(async () =>
    JSON.stringify({
      model: 'gpt-6-luna',
      answers: [{ type: 'choice', name: 'photo-1', choice: 'food' }],
    }),
  );
  const restoreBridge = NativeModules.CalendarDecisionsTransport;
  NativeModules.CalendarDecisionsTransport = {
    postMealPhotos: post,
    cancel: jest.fn(),
  };
  try {
    const disconnected = await mount();
    for (const feature of ['calendar', 'diet', 'menu'] as const) {
      const control = feature + '-feature-model-provider';
      await waitFor(() => {
        expect(screen.getByTestId(control)).toBeEnabled();
        const labels = systemChoices(control).map(option => option.label);
        expect(labels).toContain('Apple');
        for (const [expected, label] of [
          [feature !== 'menu', 'OpenAI API (Decisions)'],
          [feature === 'menu', 'OpenAI API (Responses)'],
        ] as const) {
          if (expected)
            expect(systemChoices(control)).toContainEqual(
              expect.objectContaining({ label, disabled: true }),
            );
          else expect(labels).not.toContain(label);
        }
      });
    }
    expect(discover).not.toHaveBeenCalled();
    expect(credentials).not.toHaveBeenCalled();
    await disconnected.unmount();
    account.mockResolvedValue({ connected: true, revision: 42 });
    await mount();
    const provider = 'diet-feature-model-provider';
    await waitFor(() =>
      expect(screen.getByTestId(provider)).not.toBeDisabled(),
    );
    for (const feature of ['diet', 'calendar'] as const) {
      const control = feature + '-feature-model-provider';
      await waitFor(() => {
        const labels = systemChoices(control).map(option => option.label);
        expect(labels).toEqual(
          expect.arrayContaining(['Apple', 'OpenAI API (Decisions)']),
        );
        expect(labels).toEqual([...labels].sort());
      });
    }
    await chooseSystemOption(provider, 'OpenAI API (Decisions)');
    expect(discover).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('diet-decisions-refresh'));
    await chooseSystemOption('diet-feature-model-model', 'GPT-6 Luna');
    expect(await dietClassificationModelStore.loadStrict()).toBeNull();
    await fireEvent.press(
      within(screen.getByTestId('feature-model-commit')).getByTestId(
        'provider-selection-confirm',
      ),
    );
    await waitFor(async () =>
      expect(await dietClassificationModelStore.loadStrict()).toEqual(
        expect.objectContaining({
          providerId: 'openai-api-decisions',
          modelId: 'gpt-6-luna',
        }),
      ),
    );
    expect(credentials).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    const target = await dayModel();
    if (target.status !== 'supported')
      throw new Error('No resolved closed Diet route');
    const saved = new Set<string>();
    const digest = jest.fn(sha256);
    const receiptStore = {
      has: async (value: string) => saved.has(value),
      save: async (value: string) => {
        saved.add(value);
      },
      clear: async () => {
        saved.clear();
      },
    };
    const consentInput = {
      credentialEpoch: async () => 'a'.repeat(64),
      digest,
      receipts: receiptStore,
    };
    const consent = createMealMenuRecognitionConsent({
      ...consentInput,
      scope: dayPhotoScope,
    });
    const otherScope = createMealMenuRecognitionConsent({
      ...consentInput,
      scope: mealMenuRecognitionConsentScope,
    });
    const run = () =>
      classifyDay(
        [{ assetLocalId: 'synthetic-photo', jpeg: '/9j/4AA=' } as never],
        target,
        new AbortController().signal,
        jest.fn(),
        dayModel,
        consent,
      );
    expect((await run()).results.size).toBe(0);
    expect(credentials).not.toHaveBeenCalled();
    const wrongPurpose = await otherScope.grant(target);
    expect(wrongPurpose).toMatch(/^[a-f0-9]{64}$/u);
    expect((await run()).results.size).toBe(0);
    expect(credentials).not.toHaveBeenCalled();
    const exactPurpose = await consent.grant(target);
    expect(exactPurpose).not.toBe(wrongPurpose);
    expect(await consent.has(target)).toBe(true);
    const allowed = await run();
    expect(allowed.reason).toBe('complete');
    expect(allowed.results.get('synthetic-photo')).toBe('food');
    expect(post).toHaveBeenCalledTimes(1);
    expect(digest.mock.calls[0]).toEqual([
      expect.stringContaining('meal_photo_classification'),
    ]);
  } finally {
    NativeModules.CalendarDecisionsTransport = restoreBridge;
    jest.restoreAllMocks();
  }
}
