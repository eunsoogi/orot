import {
  dietClassificationModelStore,
  loadDietClassificationSelection,
  resolveDietClassificationPhoto,
} from '../dietClassificationModel';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { resolveMealPhotoDecisions } from '../../providers/calendarDecisions/mealPhotoDecisionsAdapter';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';

jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/featurePhotoInput', () => ({
  resolveFeaturePhotoInput: jest.fn(),
}));
jest.mock(
  '../../providers/calendarDecisions/mealPhotoDecisionsAdapter',
  () => ({
    resolveMealPhotoDecisions: jest.fn(),
    isMealPhotoDecisionsOption: jest.fn(() => false),
  }),
);
jest.mock('../../providers/selection/keychainSelectionStore', () => ({
  KeychainProviderSelectionStore: jest.fn().mockImplementation(() => ({
    loadStrict: jest.fn(),
    liveWitness: jest.fn(),
  })),
}));
jest.mock('../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: { loadStrict: jest.fn(), liveWitness: jest.fn() },
}));

const apple = {
  providerId: 'apple-foundation-models',
  modelId: 'apple-foundation-models-system-default',
};
const openai = { providerId: 'openai-api-decisions', modelId: 'gpt-6-luna' };

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(dietClassificationModelStore.liveWitness)
    .mockReturnValue(() => true);
  jest.mocked(calendarModelStore.liveWitness).mockReturnValue(() => true);
  jest.mocked(calendarModelStore.loadStrict).mockResolvedValue(apple);
});

test('never inherits a remote Calendar choice for a truly absent Diet slot', async () => {
  jest.mocked(dietClassificationModelStore.loadStrict).mockResolvedValue(null);
  jest.mocked(calendarModelStore.loadStrict).mockResolvedValue(openai);
  expect(await loadDietClassificationSelection()).toBeNull();
  expect(await resolveDietClassificationPhoto()).toEqual({
    status: 'unselected',
  });
  expect(resolveMealPhotoDecisions).not.toHaveBeenCalled();
  expect(resolveSelectedAiProvider).not.toHaveBeenCalled();
});

test('keeps the explicit compatible Apple model, never rewrites it to Decisions', async () => {
  jest.mocked(dietClassificationModelStore.loadStrict).mockResolvedValue(apple);
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue({ status: 'selection-required' });
  jest
    .mocked(resolveFeaturePhotoInput)
    .mockResolvedValue({ status: 'unselected' });
  expect(await loadDietClassificationSelection()).toBe(apple);
  await resolveDietClassificationPhoto();
  expect(resolveSelectedAiProvider).toHaveBeenCalledWith({
    allowPendingContext: true,
    selectionStore: dietClassificationModelStore,
  });
  expect(resolveMealPhotoDecisions).not.toHaveBeenCalled();
});

test('only an explicit Decisions selection enters the specialized photo adapter', async () => {
  jest
    .mocked(dietClassificationModelStore.loadStrict)
    .mockResolvedValue(openai);
  jest
    .mocked(resolveMealPhotoDecisions)
    .mockResolvedValue({ status: 'unsupported' });
  expect(await resolveDietClassificationPhoto()).toEqual({
    status: 'unsupported',
  });
  expect(resolveMealPhotoDecisions).toHaveBeenCalledWith(
    openai,
    expect.any(Function),
  );
  expect(resolveSelectedAiProvider).not.toHaveBeenCalled();
});

test('retains the exact legacy local Apple choice without saving or using a remote capability', async () => {
  jest.mocked(dietClassificationModelStore.loadStrict).mockResolvedValue(null);
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue({ status: 'selection-required' });
  jest.mocked(resolveFeaturePhotoInput).mockResolvedValue({
    status: 'supported',
    destination: 'remote',
  } as never);
  expect(await loadDietClassificationSelection()).toBe(apple);
  expect(await resolveDietClassificationPhoto()).toEqual({
    status: 'unavailable',
  });
  const store = jest.mocked(resolveSelectedAiProvider).mock.lastCall?.[0]
    ?.selectionStore;
  expect(await store?.load()).toBe(apple);
  await expect(store?.save(openai)).rejects.toThrow();
  await expect(store?.clear()).rejects.toThrow();
});

test('retires inherited local routing as Calendar rotates, even after resolving the photo port', async () => {
  let live = true;
  jest.mocked(calendarModelStore.liveWitness).mockReturnValue(() => live);
  jest.mocked(dietClassificationModelStore.loadStrict).mockResolvedValue(null);
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue({ status: 'selection-required' });
  jest.mocked(resolveFeaturePhotoInput).mockImplementation(async () => {
    live = false;
    return { status: 'unselected' };
  });
  expect(await resolveDietClassificationPhoto()).toEqual({
    status: 'unavailable',
  });
});

test('a failing legacy slot does not suppress selecting a Diet model', async () => {
  jest.mocked(dietClassificationModelStore.loadStrict).mockResolvedValue(null);
  jest
    .mocked(calendarModelStore.loadStrict)
    .mockRejectedValue(new Error('Old slot unavailable'));
  expect(await loadDietClassificationSelection()).toBeNull();
});
