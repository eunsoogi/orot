import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { resolveCalendarModel } from '../../../calendarModelSettings/resolveCalendarModel';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
} from '../../../diet/mealMenuClassificationModel';
import {
  dietClassificationModelStore,
  resolveDietClassificationPhoto,
} from '../../../diet/dietClassificationModel';
import { conversationDirectPhotoPorts } from '../../../ragConversation/conversationDirectPhotoPorts';
import { useRecordingTitleEligibility } from '../../../recording/useRecordingTitleEligibility';
import { useSettingsRouteSummaries } from '../../../routes/SettingsRouteAccountSummaries';
import { t } from '../../../i18n';

jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('@react-navigation/core', () => ({
  ...jest.requireActual('@react-navigation/core'),
  useIsFocused: () => true,
}));

const provider = appleFoundationModelsProvider;
const selection = {
  providerId: provider.id,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
};
const unavailable = { status: 'available' } as const;
const reading = {
  ...unavailable,
  contextWindowTokens: 0,
  nativeContextAdmission: true,
} as const;
const owner = { isCurrent: () => true, subscribe: () => () => {} };
const chatGPTServices = {
  listAccounts: jest.fn(async () => []),
  listModels: jest.fn(),
};

let previousPhase: typeof AppState.currentState;
let availability: jest.SpyInstance;
let generate: jest.SpyInstance;
let stream: jest.SpyInstance;

beforeEach(async () => {
  previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  availability = jest.spyOn(provider, 'getAvailability');
  generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(new Error('Unexpected synthetic model request.'));
  stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw new Error('Unexpected synthetic model stream.');
    });
  await providerSelectionStore.save(selection);
  await calendarModelStore.save(selection);
  await mealMenuClassificationModelStore.save(selection);
  await dietClassificationModelStore.save(selection);
});
afterEach(() => {
  expect(generate).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
  AppState.currentState = previousPhase;
  jest.restoreAllMocks();
});

const cases = [
  { label: 'available without a window', native: unavailable, admitted: false },
  { label: 'window being read', native: reading, admitted: true },
] as const;

test.each(cases)(
  'Calendar selection boundary: $label',
  async ({ native, admitted }) => {
    availability.mockResolvedValue(native);
    const selected = await resolveCalendarModel();
    if (admitted)
      expect(selected).toMatchObject({
        status: 'ready',
        selection,
        option: { nativeContextProbePending: true },
      });
    else expect(selected).toEqual({ status: 'unavailable' });
    expect(availability).toHaveBeenCalledTimes(1);
    expect(await calendarModelStore.load()).toEqual(selection);
  },
);

test.each(cases)(
  'Menu photo selection boundary: $label',
  async ({ native, admitted }) => {
    availability.mockResolvedValue(native);
    const selected = await captureMealMenuModel().resolveSelected();
    if (admitted)
      expect(selected).toMatchObject({
        status: 'ready',
        selection,
        option: { nativeContextProbePending: true },
      });
    else expect(selected).toEqual({ status: 'unavailable' });
    expect(availability).toHaveBeenCalledTimes(1);
    expect(await mealMenuClassificationModelStore.load()).toEqual(selection);
  },
);

test.each(cases)(
  'Conversation direct photo authorization: $label',
  async ({ native, admitted }) => {
    availability.mockResolvedValue(native);
    const route = await conversationDirectPhotoPorts.authorization();
    if (admitted) {
      expect(route?.selected).toMatchObject({
        selection,
        option: { nativeContextProbePending: true },
      });
      expect(route?.current()).toBe(true);
    } else expect(route).toBeNull();
    expect(availability).toHaveBeenCalledTimes(1);
  },
);

test.each(cases)(
  'Settings summarizes the saved model without waiting for its window: $label',
  async ({ native, admitted }) => {
    availability.mockResolvedValue(native);
    const options = { chatGPTServices: chatGPTServices as never };
    const view = await renderHook(() => useSettingsRouteSummaries(options));
    try {
      await waitFor(() =>
        expect(view.result.current.selectedAiSummary).toBe(
          admitted ? '' : t('provider.selection.rowUnavailable'),
        ),
      );
      expect(availability).toHaveBeenCalledTimes(1);
      expect(await providerSelectionStore.load()).toEqual(selection);
    } finally {
      await view.unmount();
    }
  },
);

test.each(cases)(
  'Recording title action eligibility: $label',
  async ({ native, admitted }) => {
    availability.mockResolvedValue(native);
    const view = await renderHook(() =>
      useRecordingTitleEligibility('synthetic-recording', owner, true),
    );
    try {
      // Wait for the actual saved-model lookup, even for the negative case.
      await waitFor(() => expect(availability).toHaveBeenCalledTimes(1));
      await act(async () => {});
      await waitFor(() => expect(view.result.current()).toBe(admitted));
      expect(await providerSelectionStore.load()).toEqual(selection);
    } finally {
      await view.unmount();
    }
  },
);

test('Diet photo entry refuses an available model that reports no window', async () => {
  availability.mockResolvedValue(unavailable);
  expect(await resolveDietClassificationPhoto()).toEqual({
    status: 'unavailable',
  });
  expect(availability).toHaveBeenCalledTimes(1);
  expect(await dietClassificationModelStore.load()).toEqual(selection);
});
