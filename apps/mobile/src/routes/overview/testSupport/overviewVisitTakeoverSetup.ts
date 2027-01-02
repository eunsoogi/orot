import { act, fireEvent, screen } from '@testing-library/react-native';
import { productionSettingsConsentReadServices } from '../../../agent/execution/SettingsConsentReadServices';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../agent/execution/settingsConsentCatalog';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import type { SelectedAiResolution } from '../../../providers/selection/resolveSelectedAiProvider';
import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';
import * as consentRepo from '../../../storage/settingsConsentRepository';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import type { SqlDatabase } from '@orot/storage';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { overviewProfileReply } from '../overviewProfileReply';
import { visitModelId, type VisitModelKind } from './syntheticVisitReplies';
import {
  installMemoryKeychain,
  prepareVisitConsentCredential,
} from './overviewVisitTakeoverCredentials';
import {
  draftText,
  readCardStatus,
  savedText,
  texts,
  visitCreateId,
  type VisitSceneFault,
} from './overviewVisitTakeoverTypes';

const realImmediate = setImmediate;

export async function setupVisitConsentForScene(input: {
  database: SqlDatabase;
  model: VisitModelKind;
  provider: { readonly id: string };
  fault: VisitSceneFault;
}) {
  const remote = input.model !== 'on-device';
  const selection = { providerId: input.provider.id, modelId: visitModelId };
  const option = {
    provider: input.provider,
    modelId: visitModelId,
    displayName: 'Synthetic',
    privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
    availability: { status: 'available' },
    contextWindowTokens: remote ? 200_000 : 8192,
    ...(remote ? {} : { nativeContextAdmission: true }),
  } as never;
  const consentStorage = createSettingsConsentStorage(input.database);
  jest
    .spyOn(consentRepo, 'settingsConsentRepository')
    .mockResolvedValue(consentStorage);
  if (input.fault.keyCurrent) {
    jest
      .spyOn(apiCredentialMutation, 'capture')
      .mockReturnValue(input.fault.keyCurrent);
  }
  const consentPort = input.fault.useRealConsent
    ? createSettingsConsentAuthorization({
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        resolveOwner: req =>
          productionSettingsConsentReadServices.resolveOwner(req),
        readGrant: (slot, domain) => consentStorage.read(slot, domain),
        overseasTransferSelected: async () => true,
      })
    : undefined;
  const selectedAi = {
    status: 'ready',
    provider: input.provider,
    option,
    modelId: visitModelId,
    selection,
    recipient:
      settingsConsentRecipient(selection.providerId) ??
      (remote ? 'Synthetic remote' : 'on-device'),
    remoteProcessing: remote,
  } as unknown as SelectedAiResolution;
  if (input.fault.useRealConsent) {
    installMemoryKeychain();
    await prepareVisitConsentCredential({
      model: input.model,
      selection,
      selectedAi,
      grantRealConsent: input.fault.grantRealConsent,
    });
  }
  return { consentPort, selectedAi };
}

export async function waitAndReadVisitPress(input: {
  store: ReturnType<typeof createConversationSessions>;
  getReads: () => number;
}) {
  await fireEvent.press(screen.getByTestId(visitCreateId));
  const session = () => {
    const snap = input.store.getSnapshot();
    return snap.sessions.find(row => row.id === snap.activeId)!;
  };
  let calm = 0;
  for (let i = 0; i < 4000 && calm < 10; i++) {
    await act(async () => {
      jest.advanceTimersByTime(5);
      await new Promise<void>(done => realImmediate(() => done()));
    });
    const btn = screen.queryByTestId(visitCreateId);
    const free =
      (input.getReads() > 0 || i > 25) &&
      !session().busy &&
      Boolean(btn) &&
      !texts(screen.toJSON()).some(line => /만드는 중|만들고 있/.test(line)) &&
      !btn?.props.accessibilityState?.disabled &&
      !btn?.props.accessibilityState?.busy;
    calm = free ? calm + 1 : 0;
  }
  const s = session();
  const json = screen.toJSON();
  const all = texts(json);
  return {
    session: s,
    json,
    all,
    cardStatus: readCardStatus(json),
    bubble: overviewProfileReply(s, true),
    hasDraft: all.some(line => line.includes(draftText)),
    hasSaved: all.some(line => line.includes(savedText)),
  };
}
