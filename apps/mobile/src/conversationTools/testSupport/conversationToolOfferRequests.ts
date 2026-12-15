import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/featureServiceFixtures';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';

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
    bindOrdinaryMemorySidecar: () => ({
      id: 'save-ordinary-conversation-memory',
    }),
    ...extra,
  } as unknown as RagConversationObserver;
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
    observer: composer({ photoInput: { id: 'photo' } } as never),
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
