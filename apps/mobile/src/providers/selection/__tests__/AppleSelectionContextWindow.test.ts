import { appleFoundationModelsProvider } from '../../apple';
import {
  createAppleSelectionOption,
  loadAppleSelectionOption,
  visitRecommendationRequirements,
} from '../options';
import {
  isProviderSelectionOptionSelectable,
  resolveProviderSelection,
} from '../providerSelection';

afterEach(() => jest.restoreAllMocks());

const requiresNewerSystem =
  'Apple Intelligence는 iOS 26.4 이상에서 사용할 수 있어요.';

it('carries the authenticated local capacity without replacing the exact selected provider', async () => {
  jest
    .spyOn(appleFoundationModelsProvider, 'getAvailability')
    .mockResolvedValue({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    });
  const option = await loadAppleSelectionOption();
  expect(option.provider).toBe(appleFoundationModelsProvider);
  expect(option.availability).toEqual({ status: 'available' });
  expect(option.contextWindowTokens).toBe(8192);
  expect(option.nativeContextAdmission).toBe(true);
});

it('offers no model that is available but reports no window size', async () => {
  jest
    .spyOn(appleFoundationModelsProvider, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const option = await loadAppleSelectionOption();
  expect(option.availability).toEqual({
    status: 'unavailable',
    message: requiresNewerSystem,
  });
  expect(option.contextWindowTokens).toBeUndefined();
  expect(option.nativeContextAdmission).toBeUndefined();
  expect(option.nativeContextProbePending).toBeUndefined();
  expect(
    isProviderSelectionOptionSelectable(
      option,
      visitRecommendationRequirements,
    ),
  ).toBe(false);
  // A saved choice stays the saved choice, with the reason and no substitute.
  expect(
    resolveProviderSelection(
      { providerId: option.provider.id, modelId: option.modelId },
      [option],
      visitRecommendationRequirements,
    ),
  ).toEqual({
    ok: false,
    reason: 'provider-unavailable',
    message: requiresNewerSystem,
  });
});

it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
  'does not assume a window for the unusable size %s without native admission',
  capacity => {
    const option = createAppleSelectionOption('available', capacity);
    expect(option.availability).toEqual({
      status: 'unavailable',
      message: requiresNewerSystem,
    });
    expect(option.contextWindowTokens).toBeUndefined();
  },
);

it.each([2048, 4096, 8192])('keeps a reported window of %s', capacity => {
  const option = createAppleSelectionOption('available', capacity);
  expect(option.availability).toEqual({ status: 'available' });
  expect(option.contextWindowTokens).toBe(capacity);
  expect(option.nativeContextAdmission).toBeUndefined();
});

it.each([undefined, 0, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
  'keeps the model available, without a size, while admission reports %s',
  capacity => {
    const option = createAppleSelectionOption('available', capacity, true);
    expect(option.availability).toEqual({ status: 'available' });
    expect(option.nativeContextProbePending).toBe(true);
    expect(option.contextWindowTokens).toBeUndefined();
    expect(option.nativeContextAdmission).toBeUndefined();
  },
);

it.each([
  ['disabled', '기기 설정에서 Apple Intelligence를 켜 주세요.'],
  ['modelNotReady', 'Apple Intelligence 모델을 준비하고 있어요.'],
  ['unavailable', 'Apple Intelligence를 현재 사용할 수 없어요.'],
  ['unsupportedDevice', '이 기기에서는 Apple Intelligence를 사용할 수 없어요.'],
  [
    'unsupportedLanguage',
    '현재 언어 설정에서는 Apple Intelligence를 사용할 수 없어요.',
  ],
] as const)('keeps the established reason for %s', (status, message) => {
  for (const size of [undefined, 8192]) {
    const option = createAppleSelectionOption(status, size, true);
    expect(option.availability).toEqual({ status: 'unavailable', message });
    expect(option.contextWindowTokens).toBeUndefined();
    expect(option.nativeContextAdmission).toBeUndefined();
    expect(option.nativeContextProbePending).toBeUndefined();
  }
});
