import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { verifiedAnthropicSettingsCatalog } from '../testSupport/verifiedAnthropicSettingsCatalog';
import {
  act,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from '@testing-library/react-native';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../../agent/execution/consentRevision';
import { directPhotoPermission } from '../../../agent/execution/directPhotoConsentScope';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { isExactSelectedFilePermission } from '../../../agent/execution/selectedFileConsentScope';
import {
  productionSettingsConsentReadServices,
  SettingsConsentReadServicesContext,
} from '../../../agent/execution/SettingsConsentReadServices';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { photoSelection } from '../../apiKey/testSupport/apiKeyPhotoSelection';
import { providerSelectionStore } from '../keychainSelectionStore';
import { useReadSavedSelectedFileConsent } from '../useSavedSelectedFileConsent';

async function seedConsent(saved: boolean, joint = false) {
  const { selected, http, descriptor } = photoSelection(
    'anthropic-api',
    'offline',
  );
  const fixture = openSavedWebSettingsFixture(selected);
  const { selection, recipient } = fixture;
  const signal = new AbortController().signal;
  try {
    const catalog = await verifiedAnthropicSettingsCatalog(
      fixture,
      descriptor,
      selected.option.displayName,
    );
    if (joint) await calendarModelStore.save(fixture.calendarChoice);
    await saveModelSettingsConsent({
      slot: 'conversation',
      selection,
      recipient,
      remote: true,
      reviewedPhotoOption: catalog.option,
      ...(saved ? { reviewedSelectedFileOption: catalog.option } : {}),
      search: { web: false, medical: true },
      store: providerSelectionStore,
      signal,
      isCurrent: () => true,
    });
    const before = await fixture.reloaded.read('conversation');
    expect(before?.permissions).toContainEqual(directPhotoPermission);
    const authorize = createSelectedFileSettingsAuthorization();
    expect(Boolean(await authorize(selected, signal))).toBe(saved);
    let release!: () => void;
    const pending = new Promise<void>(resolve => {
      release = resolve;
    });
    let deferred = false;
    const readGrant = jest.fn<
      ReturnType<typeof productionSettingsConsentReadServices.readGrant>,
      Parameters<typeof productionSettingsConsentReadServices.readGrant>
    >(async (slot, domain) => {
      if (deferred && slot === 'conversation' && domain === 'model') {
        await pending;
        return before;
      }
      return productionSettingsConsentReadServices.readGrant(slot, domain);
    });
    const services = { ...productionSettingsConsentReadServices, readGrant };
    return {
      ...fixture,
      catalog,
      selectionView: () => fixture.selectionView(false, catalog.option),
      selected,
      signal,
      http,
      before,
      authorize,
      services,
      release,
      deferGrant: () => {
        deferred = true;
        readGrant.mockClear();
      },
    };
  } catch (error) {
    fixture.sql.close();
    throw error;
  }
}

// Delay only the mounted sheet's saved-choice read. Confirmation and authorization
// still read the real synthetic SQLite store through the production services.
test.each([
  { saved: false, edits: [true], joint: false },
  { saved: true, edits: [true, false], joint: false },
  { saved: false, edits: [true], joint: true },
  { saved: true, edits: [true, false], joint: true },
  { saved: true, edits: [], joint: false },
  { saved: false, edits: [], joint: false },
  { saved: true, edits: [false], joint: false, cancel: true },
  { saved: true, edits: [], joint: true, retire: true },
])(
  'file consent persists edits $edits over $saved with calendar $joint',
  async ({ saved, edits, joint, cancel, retire }) => {
    const f = await seedConsent(saved, joint);
    const { services, selectionView, selected, reloaded, signal } = f;
    const { release, authorize, before, commit, http, sql } = f;
    const { readGrant } = services;
    const expected = cancel ? saved : (edits.at(-1) ?? saved);
    try {
      const view = await render(
        <SettingsConsentReadServicesContext.Provider value={services}>
          {selectionView()}
        </SettingsConsentReadServicesContext.Provider>,
      );
      try {
        const toggle = () => view.getByTestId('settings-consent-selected-file');
        const press = (id: string) => fireEvent.press(view.getByTestId(id));
        await press('provider-option-0');
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        await waitFor(() =>
          expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
        );
        f.deferGrant();
        await press('provider-selection-confirm');
        await waitFor(() =>
          expect(readGrant).toHaveBeenCalledWith('conversation', 'model'),
        );
        expect(view.queryByTestId('settings-consent-selected-file')).toBeNull();
        await act(release);
        await view.findByTestId('settings-consent-selected-file');
        expect(toggle().props.value).toBe(saved);
        for (const checked of edits) {
          await fireEvent(toggle(), 'valueChange', checked);
          expect(toggle().props.value).toBe(checked);
        }
        expect(
          view.getByTestId('settings-selected-file-consent'),
        ).toHaveTextContent(/PDF 또는 UTF-8 TXT 파일 원본과 질문/);
        expect(await reloaded.read('conversation')).toEqual(before);
        if (retire) await f.authority.revoke();
        await press(
          cancel ? 'inference-disclosure-cancel' : 'inference-disclosure-allow',
        );
        if (cancel || retire) {
          expect(commit).not.toHaveBeenCalled();
          expect(await reloaded.read('conversation')).toEqual(before);
          expect(Boolean(await authorize(selected, signal))).toBe(
            saved && !retire,
          );
          expect(http.requests).toHaveLength(0);
          return;
        }
        await waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
        const stored = await reloaded.read('conversation');
        expect(stored?.permissions).toContainEqual(directPhotoPermission);
        const file = stored?.permissions.some(isExactSelectedFilePermission);
        expect(file).toBe(expected);
        expect(Boolean(await authorize(selected, signal))).toBe(expected);
        expect(
          (await reloaded.read('conversation', 'medical-search'))?.identity
            .recipient,
        ).toBe('Europe PMC');
        expect(await reloaded.read('conversation', 'public-web')).toBeNull();
        const calendar = await reloaded.read('calendar');
        expect(Boolean(calendar)).toBe(joint);
        expect(
          calendar?.permissions.some(isExactSelectedFilePermission),
        ).not.toBe(true);
        expect(http.requests).toHaveLength(0);
        expect(f.catalog.requests.map(request => request.method)).toEqual([
          'GET',
        ]);
      } finally {
        release();
        await view.unmount();
      }
    } finally {
      sql.close();
    }
  },
);

test.each(['model', 'recipient', 'reset', 'revocation'] as const)(
  'a delayed file grant cannot survive a change of %s',
  async change => {
    const f = await seedConsent(true);
    const view = await renderHook(() => useReadSavedSelectedFileConsent(), {
      wrapper: ({ children }) => (
        <SettingsConsentReadServicesContext.Provider value={f.services}>
          {children}
        </SettingsConsentReadServicesContext.Provider>
      ),
    });
    try {
      const { result } = view;
      const { option } = f.selected;
      f.deferGrant();
      const selected = new AbortController();
      const review = result.current(
        option,
        providerSelectionStore,
        selected.signal,
      );
      await waitFor(() =>
        expect(f.services.readGrant).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        if (change === 'model') {
          await providerSelectionStore.save({
            ...f.selection,
            modelId: 'another-model',
          });
        } else if (change === 'recipient') {
          const other = photoSelection('gemini-api', 'offline').selected;
          await providerSelectionStore.save({
            providerId: other.provider.id,
            modelId: other.option.modelId,
          });
        } else if (change === 'reset') {
          beginConsentReset();
          try {
            await f.reloaded.clear();
          } finally {
            finishConsentReset();
          }
        } else {
          await f.authority.revoke();
        }
        f.release();
      });
      expect(await review).toBeNull();
      expect(f.commit).not.toHaveBeenCalled();
      expect(f.http.requests).toHaveLength(0);
      expect(f.catalog.requests).toHaveLength(1);
    } finally {
      f.release();
      await view.unmount();
      f.sql.close();
    }
  },
);
