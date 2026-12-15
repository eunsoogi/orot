import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { evidenceConsentScope } from '../evidenceConsentScope';
import { createOrdinaryMemorySidecar } from '../../../ragConversation/ordinaryMemorySidecar';
import { apple, localData } from '../featureServiceFixtures';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';

/**
 * Synthetic models, data and text Conversation requests for the offer probe.
 * Owners are synthetic and only open each builder's gate; every data access
 * throws, so a probe that ran a tool would fail.
 */
export const yes = () => true;
export const noIO = () => {
  throw new Error('An offer probe must not run a tool');
};

export const selection = {
  providerId: APPLE_PROVIDER_ID,
  modelId: apple.modelId,
};
export const onDevice = {
  status: 'ready' as const,
  selection,
  option: apple,
  provider: {
    ...apple.provider,
    capabilities: { ...apple.provider.capabilities, toolCalling: true },
  },
  modelId: apple.modelId,
  recipient: 'Synthetic on-device',
  remoteProcessing: false,
};
export const remote = () => {
  const { selected } = publicEvidenceFixture();
  return {
    ...selected,
    provider: {
      ...selected.provider,
      capabilities: { ...selected.provider.capabilities, toolCalling: true },
    },
  };
};

export function textData() {
  return {
    ...localData([]).data,
    readHealthContext: noIO,
    summaryArtifactDiscovery: noIO,
    conversationArtifactDiscovery: noIO,
    researchArtifactDiscovery: noIO,
    saveConversationHistory: noIO,
    recoverConversationHistoryResult: noIO,
    openConversationArtifactStorage: noIO,
  } as unknown as ReturnType<typeof localData>['data'];
}

export const prior = '저는 매일 아침에 삼십 분씩 걸어요.';
const session = { id: 'session', version: 0 };
const lease = { lease: session, current: yes };

/** Owners shared by the composer probes; each probe adds request content. */
export function composer(extra: Partial<RagConversationObserver> = {}) {
  const owner = { ...selection, current: yes, recheck: async () => true };
  return {
    inputOrigin: 'composer',
    retentionSession: session,
    retentionRequestId: 'request',
    confirmHistorySave: noIO,
    expectedConversationModel: { ...selection, isCurrent: yes },
    templateProposalOwner: { ...owner, watch: () => () => {} },
    bindOrdinaryMemorySidecar: (runId: string) =>
      createOrdinaryMemorySidecar({ question: prior, runId, stage: noIO }),
    ...extra,
  } as unknown as RagConversationObserver;
}

// Use a submitted synthetic OCR section with the selected model and the
// same consent categories as the workflow. A flag alone misses the photo path.
export function offerPhoto(question: string, isRemote = false) {
  const selected = isRemote ? remote() : onDevice;
  return {
    stagingGeneration: 0,
    confirm: noIO,
    submitted: {
      schemaVersion: 1,
      inputRevision: 1,
      sessionId: session.id,
      requestId: 'request',
      question,
      ocr: {
        providerId: selected.provider.id,
        modelId: selected.modelId,
        recipient: selected.recipient,
        remoteProcessing: selected.remoteProcessing,
        consentScope: evidenceConsentScope({
          purpose: 'record_conversation',
          generatedArtifacts: true,
          external: false,
          publicWeb: false,
          photo: true,
        }),
        source: {
          id: '12345678-1234-4234-8234-123456789abc',
          contentHash: `sha256:${'a'.repeat(64)}`,
        },
        deletionGeneration: 0,
        sections: [
          {
            id: 'section',
            text: 'synthetic OCR',
            startOffset: 0,
            endOffset: 13,
          },
        ],
      },
    },
  } satisfies NonNullable<RagConversationObserver['photoInput']>;
}

export const textRequests: Record<
  string,
  {
    observer: RagConversationObserver;
    question?: string;
    remote?: boolean;
    literatureOnly?: boolean;
    priorStatement?: boolean;
    priorAnswer?: boolean;
    visitAdmission?: boolean;
    search?: boolean;
  }
> = {
  'composer plain': { observer: composer() },
  'composer with search consent': { observer: composer(), search: true },
  'composer literature only': {
    observer: composer(),
    search: true,
    literatureOnly: true,
  },
  'composer recording request': {
    observer: composer({ recordingClarification: { stage: noIO } } as never),
  },
  'shortcut recording request': {
    observer: composer({
      inputOrigin: 'shortcut',
      recordingClarification: { stage: noIO },
    } as never),
  },
  'composer prior statement': { observer: composer(), priorStatement: true },
  'composer answer to save': {
    observer: composer({
      retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
    } as never),
    priorAnswer: true,
  },
  'composer daily report on screen': {
    observer: composer({
      reportBookmark: { ...lease, kind: 'daily-report' },
    } as never),
  },
  'composer health summary on screen': {
    observer: composer({
      reportBookmark: { ...lease, kind: 'summary' },
    } as never),
  },
  'composer possibility report on screen': {
    observer: composer({ possibilityBookmark: lease } as never),
  },
  'composer visit questions on screen': {
    observer: composer({ visitQuestionsBookmark: lease } as never),
    visitAdmission: true,
  },
  'composer remote model': {
    observer: composer({
      retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
      reportBookmark: { ...lease, kind: 'summary' },
    } as never),
    remote: true,
    priorStatement: true,
    priorAnswer: true,
  },
  'composer photo': {
    observer: composer({ photoInput: offerPhoto('오늘 걸음 수 알려 줘.') }),
  },
  'composer selected recording': {
    observer: composer({
      selectedRecordingTranscript: { id: 'recording' },
    } as never),
  },
  'composer current statement cue': {
    observer: composer({
      reportBookmark: { ...lease, kind: 'summary' },
    } as never),
    question: '저는 매일 아침에 걸어요. 이 내용 기억해 줘',
  },
  'shortcut plain': { observer: composer({ inputOrigin: 'shortcut' }) },
  'app-finalized voice utterance': {
    observer: composer({
      expectedVoiceSelection: selection,
      retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
      reportBookmark: { ...lease, kind: 'daily-report' },
    } as never),
    priorStatement: true,
    priorAnswer: true,
  },
};
