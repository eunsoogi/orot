import { appleFoundationModelsProvider } from '../../apple';
import {
  createAppleSelectionOption,
  loadAppleSelectionOption,
} from '../options';

afterEach(() => jest.restoreAllMocks());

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
  expect(option.contextWindowTokens).toBe(8192);
  expect(option.nativeContextAdmission).toBe(true);
});

it('uses a conservative legacy window only for an available local route', () => {
  expect(createAppleSelectionOption('available').contextWindowTokens).toBe(
    4096,
  );
  expect(createAppleSelectionOption('available', 1.5).contextWindowTokens).toBe(
    4096,
  );
  expect(
    createAppleSelectionOption('available', 2048).contextWindowTokens,
  ).toBe(2048);
  expect(
    createAppleSelectionOption('disabled', 8192).contextWindowTokens,
  ).toBeUndefined();
});

it('does not issue native admission from a missing or unavailable capacity', () => {
  expect(
    createAppleSelectionOption('available', 0, true).nativeContextAdmission,
  ).toBeUndefined();
  expect(
    createAppleSelectionOption('disabled', 8192, true).nativeContextAdmission,
  ).toBeUndefined();
});
