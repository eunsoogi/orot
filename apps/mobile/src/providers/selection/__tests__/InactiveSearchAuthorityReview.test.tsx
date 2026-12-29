import { agreeOnDisclosureSheet } from '../../../agent/execution/testSupport/consentSheet';
import '../../../../test-support/mocks/safeArea';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { openMigrationSqlite } from '../../../../../../packages/storage/__tests__/migrationSqliteDatabase';
import { apple } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { resolveSelectedAiProvider } from '../../../aiFeatures/integration/provider';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../../../agent/execution/consentAuthority';
import { settingsConsentCredential } from '../../../agent/execution/settingsConsentCredential';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';
import ProviderSelectionScreen from '../ProviderSelectionScreen';
import { providerSelectionStore } from '../keychainSelectionStore';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  },
  STORAGE_TYPE: { RSA: 'KeystoreRSAECB' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));

test('an explicitly suspended local-model search stays off until a fresh mounted disclosure is accepted', async () => {
  const sqlite = openMigrationSqlite(':memory:');
  const slot = 'conversation';
  const domain = 'medical-search';
  const grants = createSettingsConsentStorage(sqlite.database);
  let saved: ConsentAuthorityState | null = null;
  let generation = 0;
  const authority = createConsentAuthority(
    {
      read: async () => saved,
      write: async state => {
        saved = state;
      },
    },
    () => (++generation).toString(16).padStart(64, '0'),
  );
  jest.mocked(settingsConsentAuthority).mockReturnValue(authority);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  const credential = {
    epoch: 'synthetic-local-credential',
    isCurrent: () => true,
    subscribe: () => () => {},
  };
  jest.mocked(settingsConsentCredential).mockResolvedValue(credential);
  let password = '';
  const keychain = {
    service: 'synthetic-local-choice',
    storage: STORAGE_TYPE.RSA,
  };
  jest
    .mocked(getGenericPassword)
    .mockImplementation(async () =>
      password ? { ...keychain, username: 'synthetic', password } : false,
    );
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (_, value, options) => {
      expect(options?.accessible).toBe(
        ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      );
      password = value;
      return keychain;
    });
  const selection = { providerId: APPLE_PROVIDER_ID, modelId: apple.modelId };
  jest.mocked(resolveSelectedAiProvider).mockImplementation(async () => {
    const current = await providerSelectionStore.load();
    return current?.providerId === selection.providerId &&
      current.modelId === selection.modelId
      ? {
          status: 'ready',
          selection,
          option: apple,
          provider: apple.provider,
          modelId: selection.modelId,
          recipient: settingsConsentRecipient(selection.providerId)!,
          remoteProcessing: false,
        }
      : { status: 'selection-required' };
  });
  const close = jest.fn();
  const screen = () => (
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[apple]}
      requirements={{ inputTypes: ['text'] }}
      selectionStore={providerSelectionStore}
      onSelectionCommitted={close}
    />
  );
  let view = await render(screen());
  const choose = () => fireEvent.press(view.getByTestId('provider-option-0'));
  const confirm = () =>
    fireEvent.press(view.getByTestId('provider-selection-confirm'));
  const allow = agreeOnDisclosureSheet;
  const localSave = () => fireEvent.press(view.getByText('동의 없이 저장'));
  const expectLocalSelection = async (commits: number) => {
    await waitFor(() => expect(close).toHaveBeenCalledTimes(commits));
    expect(await providerSelectionStore.load()).toMatchObject(selection);
  };
  try {
    await choose();
    expect(view.queryByTestId('settings-consent-medical')).toBeNull();
    await confirm();
    expect(
      view.getByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent('Europe PMC');
    expect(await grants.read(slot, domain)).toBeNull();
    // Closing the sheet saves nothing, not even the choice.
    await fireEvent(
      view.getByTestId('inference-disclosure-modal'),
      'requestClose',
    );
    expect(await providerSelectionStore.load()).toBeNull();
    expect(close).not.toHaveBeenCalled();
    await confirm();
    await localSave();
    await expectLocalSelection(1);
    expect(await authority.current()).toBeNull();
    expect(await grants.read(slot, domain)).toBeNull();
    expect(await grants.read(slot, 'public-web')).toBeNull();

    // The same canonical Settings review still allows a separate explicit grant.
    await choose();
    await confirm();
    await allow();
    await expectLocalSelection(2);
    const initial = await grants.read(slot, domain);
    expect(initial?.identity.authorityGeneration).toBe(
      (await authority.current())?.generation,
    );
    expect(initial?.identity.recipient).toBe('Europe PMC');

    // A previous suspension survives the route mount and must be renewed explicitly.
    await authority.suspend();
    expect(await authority.current()).toBeNull();
    expect(await grants.read(slot, domain)).toEqual(initial);
    await choose();
    await waitFor(() =>
      expect(view.getByTestId('provider-selection-confirm')).toBeEnabled(),
    );
    expect(view.queryByTestId('settings-consent-medical')).toBeNull();
    await confirm();
    expect(
      view.getByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent('Europe PMC');
    expect(await authority.current()).toBeNull();
    expect(await grants.read(slot, domain)).toEqual(initial);
    const savedCount = jest.mocked(setGenericPassword).mock.calls.length;
    await localSave();
    await expectLocalSelection(3);
    expect(jest.mocked(setGenericPassword)).toHaveBeenCalledTimes(savedCount);
    expect(await authority.current()).toBeNull();
    expect(await grants.read(slot, domain)).toEqual(initial);

    await choose();
    await confirm();
    await allow();
    await expectLocalSelection(4);
    const active = await authority.current();
    expect(active?.generation).not.toBe(initial?.identity.authorityGeneration);
    expect(
      (await grants.read(slot, domain))?.identity.authorityGeneration,
    ).toBe(active?.generation);
    expect(await grants.read(slot, 'public-web')).toBeNull();

    // A second approved Settings save must not lose external authority when
    // the first dialog's local-only writer resumes a held credential read.
    const commitRemote = (modelId: string) => {
      const providerId = 'openai-api-responses';
      return saveModelSettingsConsent({
        slot,
        selection: { providerId, modelId },
        recipient: settingsConsentRecipient(providerId)!,
        remote: true,
        search: { medical: true, web: false },
        store: providerSelectionStore,
        signal: new AbortController().signal,
        isCurrent: () => true,
      });
    };
    await act(async () => commitRemote('synthetic-before'));
    await view.unmount();
    view = await render(screen());
    await choose();
    await confirm();
    await view.findByText('동의 없이 저장');
    const entered = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    jest.mocked(settingsConsentCredential).mockImplementationOnce(async () => {
      entered.resolve();
      await held.promise;
      return credential;
    });
    try {
      await localSave();
      await entered.promise;
      await act(async () => commitRemote('synthetic-newer'));
      const newer = await authority.current();
      expect(newer).not.toBeNull();
      await act(async () => held.resolve());
      await view.findByRole('alert');
      expect(close).toHaveBeenCalledTimes(4);
      expect(await providerSelectionStore.load()).toMatchObject({
        modelId: 'synthetic-newer',
      });
      expect(await authority.current()).toEqual(newer);
      expect(
        (await grants.read(slot, domain))?.identity.authorityGeneration,
      ).toBe(newer?.generation);
    } finally {
      held.resolve();
    }
  } finally {
    await view.unmount();
    sqlite.close();
  }
});
