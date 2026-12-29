import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import type { ReactElement, ReactNode } from 'react';
import {
  render,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  ModelSettingsServicesContext,
  useModelSettingsServices,
} from '../../agent/execution/ModelSettingsServices';
import { saveReviewedOpenAiVoicePair } from '../../voiceSettings/saveReviewedOpenAiVoicePair';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';
import {
  createAppleSelectionOption,
  APPLE_FOUNDATION_MODEL_SELECTION_ID,
} from '../../providers/selection/options';
import { openFeatureModelChoices } from './openFeatureModelChoices';

/** Keep protected writes real while supplying the existing synthetic native capability. */
export function FeatureModelPersistenceHarness({
  children,
}: {
  children: ReactNode;
}) {
  const services = useModelSettingsServices();
  return (
    <ModelSettingsServicesContext.Provider
      value={{
        ...services,
        voicePair: {
          runtimeAvailable: true,
          commit: saveReviewedOpenAiVoicePair,
        },
      }}
    >
      {children}
    </ModelSettingsServicesContext.Provider>
  );
}

export async function chooseLocalFeatureModel(
  feature: 'conversation' | 'calendar' | 'diet',
) {
  await openFeatureModelChoices(feature, 'Apple');
  await chooseSystemOption(
    feature + '-feature-model-model',
    'Apple Intelligence',
  );
}

export async function chooseVoicePair(
  backend: 'GPT-6 Sol' | 'GPT-6 Luna',
  speech = true,
) {
  await openFeatureModelChoices('voice', 'OpenAI API');
  const refresh = await screen.findByTestId('voice-model-refresh');
  await waitFor(() => expect(refresh).toBeEnabled());
  await fireEvent.press(refresh);
  if (speech)
    await chooseSystemOption('voice-feature-model-model', 'GPT-Live-1.1');
  await chooseSystemOption('voice-feature-model-tool', backend);
}

export async function saveFeatureModel(voice = false) {
  const id = voice ? 'voice-settings-save' : 'provider-selection-confirm';
  // The measured native dock or its fallback owns this same accessible action.
  const button = await screen.findByTestId(id);
  expect(screen.getAllByTestId(id)).toHaveLength(1);
  expect(button).toBeVisible();
  await waitFor(() => expect(button).toBeEnabled());
  await fireEvent.press(button);
}

export async function reviewFeatureModel(allow: boolean) {
  if (allow) await agreeOnDisclosureSheet();
  else
    // Closing saves nothing for every model; the second button can still save the choice.
    await fireEvent(
      await screen.findByTestId('inference-disclosure-modal'),
      'requestClose',
    );
  await waitFor(() =>
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull(),
  );
}

export function mockFeatureVoiceCatalog() {
  let ids = ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'];
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      ({
        url: 'https://api.openai.com/v1/models',
        ok: true,
        status: 200,
        json: async () => ({ data: ids.map(id => ({ id })) }),
      }) as Response,
  );
  return {
    retireOldTool: () => {
      ids = ['gpt-live-1.1', 'gpt-6-luna'];
    },
    restore: () => fetch.mockRestore(),
  };
}

export async function assertFeatureModelRoundTrip(
  route: () => ReactElement,
  db: { readSpeechAndTool: () => Promise<unknown> },
) {
  const fetch = mockFeatureVoiceCatalog();
  const mounted = () =>
    render(
      <FeatureModelPersistenceHarness>
        {route()}
      </FeatureModelPersistenceHarness>,
    );
  const selection = async (feature: 'conversation' | 'calendar' | 'diet') =>
    ({
      conversation: providerSelectionStore,
      calendar: calendarModelStore,
      diet: dietClassificationModelStore,
    })[feature].load();
  const expected = {
    providerId: createAppleSelectionOption('available', 4096).provider.id,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  };
  let view: Awaited<ReturnType<typeof mounted>> | undefined;
  try {
    view = await mounted();
    await chooseLocalFeatureModel('conversation');
    expect(await selection('conversation')).toBeNull();
    await saveFeatureModel();
    await reviewFeatureModel(false);
    expect(await selection('conversation')).toBeNull();
    await saveFeatureModel();
    await reviewFeatureModel(true);
    await waitFor(async () =>
      expect(await selection('conversation')).toEqual(expected),
    );
    expect(await selection('diet')).toBeNull();
    expect(await selection('calendar')).toBeNull();

    for (const feature of ['diet', 'calendar'] as const) {
      await chooseLocalFeatureModel(feature);
      expect(await selection(feature)).toBeNull();
      await saveFeatureModel();
      await waitFor(async () =>
        expect(await selection(feature)).toEqual(expected),
      );
    }
    expect(await db.readSpeechAndTool()).toBeNull();
    await chooseVoicePair('GPT-6 Sol');
    expect(await db.readSpeechAndTool()).toBeNull();
    await saveFeatureModel(true);
    await reviewFeatureModel(false);
    expect(await db.readSpeechAndTool()).toBeNull();
    await saveFeatureModel(true);
    await reviewFeatureModel(true);
    await waitFor(async () =>
      expect(await db.readSpeechAndTool()).toMatchObject({
        speechModel: 'gpt-live-1.1',
        backendModel: 'gpt-6-sol',
      }),
    );
    for (const feature of ['conversation', 'diet', 'calendar'] as const)
      expect(await selection(feature)).toEqual(expected);

    await view.unmount();
    view = undefined;
    let reopened = await mounted();
    try {
      for (const feature of ['conversation', 'diet', 'calendar'] as const)
        await waitFor(() =>
          expect(
            screen.getByTestId(feature + '-feature-model-model'),
          ).toHaveProp('accessibilityValue', { text: 'Apple Intelligence' }),
        );
      await openFeatureModelChoices('voice', 'OpenAI API');
      await waitFor(() =>
        expect(screen.getByTestId('voice-feature-model-tool')).toHaveProp(
          'accessibilityValue',
          {
            text: 'GPT-6 Sol',
          },
        ),
      );
      fetch.retireOldTool();
      await chooseVoicePair('GPT-6 Luna', false);
      await saveFeatureModel(true);
      await reviewFeatureModel(true);
      await waitFor(async () =>
        expect(await db.readSpeechAndTool()).toMatchObject({
          speechModel: 'gpt-live-1.1',
          backendModel: 'gpt-6-luna',
        }),
      );
      await reopened.unmount();
      reopened = await mounted();
      await openFeatureModelChoices('voice', 'OpenAI API');
      await waitFor(() =>
        expect(screen.getByTestId('voice-feature-model-tool')).toHaveProp(
          'accessibilityValue',
          {
            text: 'GPT-6 Luna',
          },
        ),
      );
      expect(screen.getByTestId('voice-feature-model-model')).toHaveProp(
        'accessibilityValue',
        {
          text: 'GPT-Live-1.1',
        },
      );
    } finally {
      await reopened.unmount();
    }
  } finally {
    await view?.unmount();
    fetch.restore();
  }
}
