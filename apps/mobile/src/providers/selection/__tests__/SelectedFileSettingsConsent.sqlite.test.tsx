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
import { useSavedSelectedFileConsent } from '../useSavedSelectedFileConsent';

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
    const readGrant = jest.fn(async () => {
      await pending;
      return before;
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
      pending,
    };
  } catch (error) {
    fixture.sql.close();
    throw error;
  }
}

// Delay only the mounted switch's preload. Confirmation and authorization
// still read the real synthetic SQLite store through the production services.
test.each([
  { saved: false, edits: [true], joint: false },
  { saved: true, edits: [true, false], joint: false },
  { saved: false, edits: [true], joint: true },
  { saved: true, edits: [true, false], joint: true },
  { saved: true, edits: [], joint: false },
  { saved: false, edits: [], joint: false },
])(
  'file consent persists edits $edits over $saved with calendar $joint',
  async ({ saved, edits, joint }) => {
    const f = await seedConsent(saved, joint);
    const { services, selectionView, selected, reloaded, signal } = f;
    const { release, pending, authorize, before, commit, http, sql } = f;
    const { readGrant } = services;
    const expected = edits.at(-1) ?? saved;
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
        await waitFor(() =>
          expect(readGrant).toHaveBeenCalledWith('conversation', 'model'),
        );
        expect(toggle().props.value).toBe(false);
        for (const checked of edits) {
          await fireEvent(toggle(), 'valueChange', checked);
          expect(toggle().props.value).toBe(checked);
        }
        await act(async () => {
          release();
          await pending;
        });
        expect(toggle().props.value).toBe(expected);
        expect(await reloaded.read('conversation')).toEqual(before);
        await waitFor(() =>
          expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
        );
        await press('provider-selection-confirm');
        if (edits.length) {
          const scope = await view.findByTestId('inference-disclosure-scope');
          const fileCopy = /PDF 또는 UTF-8 TXT/;
          if (expected) {
            expect(scope).toHaveTextContent(fileCopy);
          } else {
            expect(scope).not.toHaveTextContent(fileCopy);
          }
          await press('inference-disclosure-allow');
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
        const purposes = calendar?.permissions.map(p => p.purpose) ?? [];
        expect(purposes).not.toContain('conversation_selected_file');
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
    const view = await renderHook(
      () => useSavedSelectedFileConsent(providerSelectionStore),
      {
        wrapper: ({ children }) => (
          <SettingsConsentReadServicesContext.Provider value={f.services}>
            {children}
          </SettingsConsentReadServicesContext.Provider>
        ),
      },
    );
    try {
      const { result } = view;
      const { option } = f.selected;
      await act(async () => result.current.choose(option, true));
      await waitFor(() =>
        expect(f.services.readGrant).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        if (change === 'model') {
          result.current.choose({ ...option, modelId: 'another-model' });
        } else if (change === 'recipient') {
          const other = photoSelection('gemini-api', 'offline').selected;
          result.current.choose(other.option);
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
        await f.pending;
      });
      expect(result.current.enabled).toBe(false);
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
