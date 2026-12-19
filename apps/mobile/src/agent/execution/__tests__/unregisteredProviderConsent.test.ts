import { act, renderHook } from '@testing-library/react-native';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import * as calendarResolver from '../../../calendarModelSettings/resolveCalendarModel';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';
import * as consentAuthority from '../../../storage/settingsConsentAuthority';
import * as consentRepository from '../../../storage/settingsConsentRepository';
import {
  canDiscloseDirectPhoto,
  isDirectPhotoPair,
} from '../directPhotoConsentScope';
import { prepareJointCalendarReview } from '../prepareJointCalendarReview';
import { saveModelSettingsConsent } from '../saveModelSettingsConsent';
import { settingsPermissionsForFeature } from '../settingsConsentCatalog';
import { settingsConsentCredential } from '../settingsConsentCredential';
import { settingsConsentRecipient } from '../settingsConsentRecipient';
import { settingsConsentAuthority as syntheticAuthority } from '../testSupport/syntheticConsentAuthority';
import { useModelConsentSave } from '../useModelConsentSave';
import {
  disclosureFor,
  useModelSettingsReview,
} from '../useModelSettingsReview';

/**
 * The consent policy files fail closed for a provider they do not know: no remote
 * disclosure, no grant, no credential owner and no photo permission. Saving the
 * selection of an on-device option stays allowed and writes no grant. These pin the
 * existing behavior; this refactor does not change consent.
 */
const remoteId = 'test-remote-model';
const localId = testOnDeviceProvider().id;
const modelId = 'synthetic-model';
const option = (
  id: string,
  privacyBoundary: 'on-device' | 'selected-context-remote',
) =>
  ({
    provider: { id },
    modelId,
    displayName: 'Synthetic',
    privacyBoundary,
  }) as never;
const selectionStore = () => ({
  load: jest.fn(async () => null),
  save: jest.fn(),
});

afterEach(() => jest.restoreAllMocks());

it('builds no disclosure and commits nothing for an unregistered remote provider', async () => {
  for (const slot of ['calendar', 'conversation'] as const)
    expect(() =>
      disclosureFor(
        slot,
        option(remoteId, 'selected-context-remote'),
        undefined,
        undefined,
        false,
      ),
    ).toThrow('Unknown transmission recipient');
  const commit = jest.fn();
  const { result } = await renderHook(() =>
    useModelSettingsReview('conversation', true, {}, 'key', {} as never, true),
  );
  await act(async () => {
    await expect(
      result.current.review(
        option(remoteId, 'selected-context-remote'),
        undefined,
        commit,
      ),
    ).rejects.toThrow('Unknown transmission recipient');
  });
  expect(commit).not.toHaveBeenCalled();
});

it('saves an unregistered on-device selection without writing a grant', async () => {
  const store = selectionStore();
  // Exercise the real presentation and serialized suspension lifecycle, not a legacy dispatch-only fake.
  const authority = syntheticAuthority('conversation');
  const suspend = jest.spyOn(authority, 'suspendForJointReplacement');
  const grants = jest
    .spyOn(consentRepository, 'settingsConsentRepository')
    .mockRejectedValue(new Error('grant storage must stay closed'));
  jest
    .spyOn(consentAuthority, 'settingsConsentAuthority')
    .mockReturnValue(authority);
  const local = option(localId, 'on-device');
  const { result } = await renderHook(() => ({
    review: useModelSettingsReview(
      'conversation',
      true,
      {},
      'key',
      store as never,
      true,
    ).review,
    save: useModelConsentSave('conversation', store as never),
  }));
  await act(async () => {
    expect(
      await result.current.review(local, undefined, (current, photo) =>
        result.current.save(local, undefined, current, photo),
      ),
    ).toBe(true);
  });
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(store.save).toHaveBeenCalledWith({ providerId: localId, modelId });
  expect(suspend).toHaveBeenCalledTimes(1);
  expect(await authority.reviewPresentationState()).toMatchObject({
    kind: 'suspended',
  });
  expect(grants).not.toHaveBeenCalled();
});

it('does not save an on-device selection after its authority observation retires', async () => {
  const store = selectionStore();
  const authority = syntheticAuthority('calendar');
  const observe = authority.reviewPresentationState;
  jest
    .spyOn(authority, 'reviewPresentationState')
    .mockImplementationOnce(async () => {
      const observed = await observe();
      // Retire the real captured presentation before the writer can commit.
      await authority.revoke();
      return observed;
    });
  const suspend = jest.spyOn(authority, 'suspendForJointReplacement');
  jest
    .spyOn(consentAuthority, 'settingsConsentAuthority')
    .mockReturnValue(authority);
  const grants = jest.spyOn(consentRepository, 'settingsConsentRepository');
  await expect(
    saveModelSettingsConsent({
      slot: 'calendar',
      remote: false,
      recipient: 'On device',
      selection: { providerId: localId, modelId },
      store: store as never,
      isCurrent: () => true,
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('Settings decision cancelled');
  expect(suspend).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
  expect(grants).not.toHaveBeenCalled();
  expect(await observe()).toMatchObject({ kind: 'revoked' });
});

it.each(['conversation', 'calendar'] as const)(
  'stops an unregistered remote %s save before any selection or grant',
  async slot => {
    const stage = jest.fn();
    const grants = jest
      .spyOn(consentRepository, 'settingsConsentRepository')
      .mockResolvedValue({ stage } as never);
    const store = selectionStore();
    await expect(
      saveModelSettingsConsent({
        slot,
        remote: true,
        recipient: 'Synthetic recipient',
        selection: { providerId: remoteId, modelId },
        store: store as never,
        reviewedPhotoOption: option(remoteId, 'selected-context-remote'),
        isCurrent: () => true,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('Account permission identity unavailable');
    expect(store.save).not.toHaveBeenCalled();
    expect(grants).not.toHaveBeenCalled();
    expect(stage).not.toHaveBeenCalled();
  },
);

it('gives an unregistered provider no photo permission, recipient or credential owner', async () => {
  for (const id of [remoteId, localId]) {
    expect(settingsConsentRecipient(id)).toBeNull();
    expect(await settingsConsentCredential(id, true)).toBeNull();
    expect(isDirectPhotoPair(id, modelId)).toBe(false);
    expect(canDiscloseDirectPhoto(option(id, 'selected-context-remote'))).toBe(
      false,
    );
    for (const slot of ['conversation', 'calendar'] as const)
      expect(
        settingsPermissionsForFeature(slot, id, {
          directPhoto: true,
          analysisPhotos: true,
        }),
      ).toEqual(settingsPermissionsForFeature(slot, id));
  }
});

it('refuses a joint calendar review when either party is unregistered', async () => {
  jest.spyOn(calendarModelStore, 'liveWitness').mockReturnValue(() => true);
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(null);
  const resolve = jest.spyOn(calendarResolver, 'resolveCalendarModel');
  const known = 'openai-api-decisions';
  const attempt = (conversation: string, calendar: string) => {
    resolve.mockResolvedValue({
      ...(option(calendar, 'selected-context-remote') as object),
      recipient: settingsConsentRecipient(calendar) ?? 'Synthetic',
      status: 'ready',
      remoteProcessing: true,
    } as never);
    return prepareJointCalendarReview(
      option(conversation, 'selected-context-remote'),
      undefined,
      new AbortController().signal,
      () => true,
    );
  };
  expect(await attempt(known, known)).toBeTruthy();
  expect(await attempt(remoteId, known)).toBeNull();
  expect(await attempt(known, remoteId)).toBeNull();
});
