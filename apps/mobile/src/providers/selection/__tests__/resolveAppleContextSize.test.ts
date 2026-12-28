import { appleFoundationModelsProvider } from '../../apple';
import { requireSelectedAi } from '../../../aiFeatures/integration/provider';
import { resolveSelectedAiProvider } from '../resolveSelectedAiProvider';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../options';
import { providerSelectionText } from '../text';
import type { ConversationModelDisplayObserver } from '../selectedAiResolverTypes';

const selection = {
  providerId: appleFoundationModelsProvider.id,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
};
const sized = {
  status: 'available',
  contextWindowTokens: 8192,
  nativeContextAdmission: true,
} as const;
const reading = { ...sized, contextWindowTokens: 0 } as const;

function fixture() {
  const selectionStore = {
    load: jest.fn(async () => selection),
    save: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  };
  // No account, catalog or remote option may be read for the local choice.
  const chatGPTServices = { listAccounts: jest.fn(), listModels: jest.fn() };
  return {
    selectionStore,
    chatGPTServices,
    options: { selectionStore, chatGPTServices: chatGPTServices as never },
    availability: jest.spyOn(appleFoundationModelsProvider, 'getAvailability'),
  };
}
const display: ConversationModelDisplayObserver = {
  selection: () => undefined,
  savedPlatformName: () => undefined,
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('keeps a saved local choice and names the reason when no size is reported', async () => {
  const f = fixture();
  f.availability.mockResolvedValue({ status: 'available' });
  await expect(resolveSelectedAiProvider(f.options)).resolves.toEqual({
    status: 'unavailable',
  });
  await expect(resolveSelectedAiProvider(f.options, display)).resolves.toEqual({
    status: 'unavailable',
    platformMessage: providerSelectionText.appleRequiresNewerSystem,
  });
  expect(f.selectionStore.save).not.toHaveBeenCalled();
  expect(f.selectionStore.clear).not.toHaveBeenCalled();
  expect(f.chatGPTServices.listAccounts).not.toHaveBeenCalled();
});

it('waits for a size that is still being read before a request can use it', async () => {
  const f = fixture();
  f.availability.mockResolvedValueOnce(reading).mockResolvedValue(sized);
  const resolved = resolveSelectedAiProvider(f.options);
  await jest.advanceTimersByTimeAsync(1000);
  await expect(resolved).resolves.toMatchObject({
    status: 'ready',
    option: { contextWindowTokens: 8192, nativeContextAdmission: true },
  });
  expect(f.availability).toHaveBeenCalledTimes(2);
});

it('refuses only the current request when the size stays unread, then recovers', async () => {
  const f = fixture();
  f.availability.mockResolvedValue(reading);
  const first = resolveSelectedAiProvider(f.options);
  await jest.advanceTimersByTimeAsync(1000);
  const refused = await first;
  expect(refused).toEqual({
    status: 'unavailable',
    reason: 'apple-model-not-ready',
  });
  expect(() => requireSelectedAi(refused)).toThrow(
    expect.objectContaining({ status: 'apple-model-not-ready' }),
  );
  f.availability.mockResolvedValue(sized);
  await expect(resolveSelectedAiProvider(f.options)).resolves.toMatchObject({
    status: 'ready',
  });
});

it.each(['display', 'presentation'] as const)(
  'never presents a size that is still being read as unavailable: %s',
  async mode => {
    const f = fixture();
    f.availability.mockResolvedValue(reading);
    const resolved =
      mode === 'display'
        ? resolveSelectedAiProvider(f.options, display)
        : resolveSelectedAiProvider({
            ...f.options,
            allowPendingContext: true,
          });
    await expect(resolved).resolves.toMatchObject({
      status: 'ready',
      option: { nativeContextProbePending: true },
    });
    expect(f.availability).toHaveBeenCalledTimes(1);
  },
);
