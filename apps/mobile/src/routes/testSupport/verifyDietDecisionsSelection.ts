import { installMealPhotoReceipts } from '../../diet/testSupport/installMealPhotoReceipts';
import { sha256 } from '../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { installNativeModule } from '../../../test-support/installNativeModule';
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
  const credentials = jest.spyOn(
    voiceSettingsStore,
    'classificationCredentials',
  );
  const modelCatalogUrl = 'https://api.openai.com/v1/models';
  // Exercise the production refresh, cache, epoch and Decisions witness. Only
  // the authenticated model-list response is synthetic; no inference is sent.
  const listing = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => {
      if (
        input !== modelCatalogUrl ||
        (init?.method !== undefined && init.method !== 'GET') ||
        init?.body != null
      ) {
        throw new Error('Unexpected synthetic catalog request');
      }
      return {
        url: modelCatalogUrl,
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: calendarDecisionsModel }] }),
      } as Response;
    });
  const post = jest.fn(async () =>
    JSON.stringify({
      model: calendarDecisionsModel,
      answers: [{ type: 'choice', name: 'photo-1', choice: 'food' }],
    }),
  );
  const restoreBridge = installNativeModule('CalendarDecisionsTransport', {
    postMealPhotos: post,
    cancel: jest.fn(),
  });
  const removeReceipts = installMealPhotoReceipts();
  let view: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    await voiceSettingsStore.setAccountKey('');
    view = await mount();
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
    expect(listing).not.toHaveBeenCalled();
    expect(credentials).not.toHaveBeenCalled();
    await view.unmount();
    view = undefined;
    await voiceSettingsStore.setAccountKey('synthetic-key-never-sent');
    view = await mount();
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
    const model = 'diet-feature-model-model';
    expect(listing).not.toHaveBeenCalled();
    expect(systemChoices(model).map(option => option.label)).not.toContain(
      'GPT-6 Luna',
    );
    await fireEvent.press(screen.getByTestId('diet-decisions-refresh'));
    await chooseSystemOption(model, 'GPT-6 Luna');
    expect(listing).toHaveBeenCalledTimes(1);
    expect(listing).toHaveBeenCalledWith(
      modelCatalogUrl,
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(listing.mock.calls[0]?.[1]?.body).toBeUndefined();
    expect(await dietClassificationModelStore.loadStrict()).toBeNull();
    await fireEvent.press(
      within(screen.getByTestId('feature-model-commit')).getByTestId(
        'provider-selection-confirm',
      ),
    );
    expect(await dietClassificationModelStore.loadStrict()).toBeNull();
    await fireEvent.press(
      await screen.findByTestId('inference-disclosure-allow'),
    );
    await waitFor(async () =>
      expect(await dietClassificationModelStore.loadStrict()).toEqual(
        expect.objectContaining({
          providerId: 'openai-api-decisions',
          modelId: calendarDecisionsModel,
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
      credentialEpoch: () => voiceSettingsStore.consentAccountEpoch(),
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
    try {
      await view?.unmount();
      await voiceSettingsStore.setAccountKey('');
    } finally {
      restoreBridge();
      removeReceipts();
      jest.restoreAllMocks();
    }
  }
}
