import { NativeModules } from 'react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../../agent/execution/settingsConsentCatalog';
import type { SettingsConsentPermission } from '../../../agent/execution/settingsConsentGrant';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { selectedFileTransfer } from '../../../agent/execution/selectedFileConsentScope';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import * as protection from '../../../encounterReview/localEncounterProtection';
import { createSelectedFileSettingsAuthorization } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationSessionOptions } from '../../../ragConversation/conversationSessionTypes';
import { currentConversationMessages } from '../../../ragConversation/currentConversationMessages';
import { dispatchConversationFileSend } from '../../../ragConversation/dispatchConversationFileSend';
import type { ConversationFileSections } from '../../../ragConversation/conversationFileTurnTypes';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import type { SelectedAiResolution } from '../provider';
import { createRagConversationService } from '../ragConversationService';
import { apple } from './featureServiceFixtures';
import {
  syntheticFileModel,
  type FileTurnHooks,
  type FileTurnModel,
} from './selectedFileTurnModels';

export const fileTurnText = 'Synthetic note: exactly 37 items.';
export const syntheticFiles = {
  pdf: {
    receipt: {
      id: 'private-receipt-pdf',
      mediaType: 'application/pdf',
      byteCount: 9,
      name: 'Synthetic lab results.pdf',
    },
    base64: 'JVBERi0xLjQK',
    sections: [{ text: fileTurnText, pageNumber: 1 }],
  },
  txt: {
    receipt: {
      id: 'private-receipt-txt',
      mediaType: 'text/plain',
      byteCount: fileTurnText.length,
      name: 'Synthetic lab note.txt',
    },
    base64: 'U3ludGhldGljIG5vdGU6IGV4YWN0bHkgMzcgaXRlbXMu',
    sections: [{ text: fileTurnText }],
  },
} as const;
export type SyntheticFile = keyof typeof syntheticFiles;

/**
 * One file question through the composer's own send, the real Settings
 * permission check, the real native wrapper and the real shared workflow. Only
 * the model, the native file module and the stored permission are synthetic.
 */
export function selectedFileTurn(
  kind: FileTurnModel,
  data: AiFeatureLocalData,
  hooks: FileTurnHooks & {
    contextWindowTokens?: number;
    /** Overrides where the model runs, without changing what it declares. */
    remoteProcessing?: boolean;
    retention?: ConversationSessionOptions['retention'];
    /** Runs when the answer is final and saved, before the store shows it. */
    onOutcome?: () => void;
    /** The app's own session options, bound to the model of this turn. */
    sessionOptions?: (
      selected: Extract<SelectedAiResolution, { status: 'ready' }>,
    ) => ConversationSessionOptions;
    /** The existing check for every request that is not a file transfer. */
    authorize?: ExecutionConsentPort['authorize'];
    fileSignal?: AbortSignal;
  } = {},
) {
  const model = syntheticFileModel(kind, hooks);
  const { provider, modelId } = model;
  const { remoteProcessing = kind !== 'on-device' } = hooks;
  const recipient = settingsConsentRecipient(provider.id)!;
  const selected = {
    status: 'ready',
    selection: { providerId: provider.id, modelId },
    option: {
      ...apple,
      provider,
      modelId,
      privacyBoundary: remoteProcessing
        ? 'selected-context-remote'
        : 'on-device',
      ...(hooks.contextWindowTokens === undefined
        ? {}
        : { contextWindowTokens: hooks.contextWindowTokens }),
    },
    provider,
    modelId,
    recipient,
    remoteProcessing,
    ...(remoteProcessing
      ? {}
      : {
          onDeviceSelectionWitness: {
            isCurrent: () => true,
            subscribe: () => () => {},
          },
        }),
  } as Extract<SelectedAiResolution, { status: 'ready' }>;

  // The stored Settings permission, as the person last saved it.
  const listeners = new Set<() => void>();
  let permissions: readonly SettingsConsentPermission[] = [];
  let revision = 0;
  const setPermissions = (value: readonly SettingsConsentPermission[]) => {
    permissions = value;
    revision += 1;
    [...listeners].forEach(listener => listener());
  };
  const allow = (
    reviewed: Parameters<typeof settingsPermissionsForFeature>[2] = {
      selectedFile: selectedFileTransfer(selected),
    },
  ) =>
    setPermissions(
      settingsPermissionsForFeature('conversation', provider.id, reviewed),
    );
  const identity = {
    ...selected.selection,
    recipient,
    authorityGeneration: 'synthetic-generation',
    credentialEpoch: 'synthetic-epoch',
  };
  const grant = createSelectedFileSettingsAuthorization({
    resolveOwner: async () => {
      const held = revision;
      return {
        slot: 'conversation',
        domain: 'model',
        identity,
        isCurrent: () => held === revision,
        subscribeInvalidation: listener => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    },
    readGrant: async () => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity,
      permissions,
    }),
  });

  jest
    .spyOn(protection, 'bindLocalProtectedDataGeneration')
    .mockReturnValue(async (current = () => true) => current());
  const native = (NativeModules.ConversationFilePickerModule = {
    consumeVerifiedOriginal: jest.fn(),
    consumeVerifiedLocalText: jest.fn(),
    removeFile: jest.fn(async () => null),
  });
  const stage = (
    file: SyntheticFile,
    sections?: 'none' | ConversationFileSections,
  ) => {
    const { receipt, base64, sections: text } = syntheticFiles[file];
    const { id: receiptId, mediaType, byteCount } = receipt;
    const row = {
      receiptId,
      mediaType,
      byteCount,
      contentHash: 'sha256:' + 'a'.repeat(64),
      ...(sections === 'none' ? {} : { sections: sections ?? text }),
    };
    if (sections === 'none')
      native.consumeVerifiedLocalText.mockRejectedValue({
        code: 'INVALID_CONTENT',
      });
    else native.consumeVerifiedLocalText.mockResolvedValue(row);
    native.consumeVerifiedOriginal.mockResolvedValue({
      ...row,
      base64,
      ...(file === 'txt' ? { utf8Text: fileTurnText } : {}),
    });
    return receipt;
  };

  const consent: ExecutionConsentPort = {
    authorize: hooks.authorize ?? (async () => 'authorized'),
  };
  // The app takes the consent only from Settings.
  markSettingsOnlyExecutionConsent(consent);
  const service = createRagConversationService({
    consent,
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    registry: hooks.registry ?? new LocalEvidenceReferenceRegistry(),
    ragRunner: hooks.ragRunner ?? runRagConversationTurn,
    loadLocalData: async () => data,
    selectedAi: async () => selected,
    overviewDailyReport: hooks.overviewDailyReport,
  });
  const store = createConversationSessions(
    hooks.sessionOptions?.(selected) ??
      (hooks.retention ? { retention: hooks.retention } : {}),
  );
  const id = store.getSnapshot().activeId;
  const onConsumed = jest.fn();
  return {
    ...model,
    allow,
    setPermissions,
    native,
    onConsumed,
    selected,
    service,
    store,
    id,
    /** The composer's send button, with this file attached. */
    ask(
      file: SyntheticFile,
      question = 'How many items are in the note?',
      sections?: 'none' | ConversationFileSections,
      target = store,
    ) {
      const receipt = stage(file, sections);
      const { activeId } = target.getSnapshot();
      target.setDraft(activeId, question);
      return dispatchConversationFileSend({
        store: target,
        id: activeId,
        receipt,
        draftKey: 'draft',
        selectedLabel: 'File',
        signal: hooks.fileSignal ?? new AbortController().signal,
        isCurrent: () => true,
        onConsumed,
        send: (...args) => service(...args).finally(hooks.onOutcome),
        ports: hooks.filePorts ?? {
          grant,
          authorization: async () => ({
            selected,
            current: () => true,
            subscribe: () => () => {},
          }),
        },
      });
    },
    lastRow: () =>
      currentConversationMessages(
        store.getSnapshot().sessions.find(item => item.id === id)!,
      ).at(-1),
  };
}
