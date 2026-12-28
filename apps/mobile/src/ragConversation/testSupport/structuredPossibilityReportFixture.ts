import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceChunk } from '@orot/rag';
import type { RagConversationRunOptions } from '../service';
import { t } from '../../i18n';

/** Synthetic report bodies and evidence identities shared by contract and workflow tests. */
export const answer = {
  observations: 'Synthetic reported observation.',
  explanations: 'Synthetic tentative explanation, not a diagnosis.',
  evidence: 'Synthetic support; contrary evidence is unknown.',
  unknowns: 'Synthetic missing information.',
  nextSteps: 'Synthetic question for a clinician.',
};
type ReportRequest = Pick<LanguageModelRequest, 'messages' | 'responseFormat'>;
/** The current report wire names its own source field in the request. */
export const asksForReportSources = (request: ReportRequest) =>
  JSON.stringify([request.messages, request.responseFormat]).includes(
    'supportingEvidenceIds',
  );
/** Put the selected source where the exact request asks for it: inside the
 * value on the current wire, in the envelope on a recorded older one. */
export function sourcedReportResponse(
  request: ReportRequest,
  value: JsonObject,
  source: string,
): JsonObject {
  return asksForReportSources(request)
    ? { type: 'result', value: { ...value, supportingEvidenceIds: [source] } }
    : { type: 'result', value, citations: [source] };
}
/** Typed limited report from the synthetic mounted measurement. It reports
 * a known observation and does not name a disease without evidence. */
export const limitedConsultedAnswer = {
  observations: '기록에 분당 72회의 심박수 측정값이 있어요.',
  explanations: '이 기록만으로 원인을 구분하기 어려워요.',
  evidence: '10월 1일에 기록된 심박수 측정값을 참고했어요.',
  unknowns: '측정값과 함께 나타난 증상은 이 기록에 적혀 있지 않아요.',
  nextSteps: '이 수치와 함께 진료에서 어떤 변화를 설명하면 좋을까요?',
};
export const record = {
  sourceKind: 'personal_record' as const,
  sourceId: 'record',
  sourceRevision: '1',
  evidenceId: 'record-1',
  evidenceRevision: '1',
  locator: { kind: 'structured_record', recordId: 'record-1' },
  effectiveTime: null,
  reviewState: 'reviewed' as const,
  content: 'Synthetic reported observation.',
};
export const input = {
  request: t('conversationActions.possibilities'),
  context: { intent: 'possibilities', explicitPossibilityChoice: true },
  evidence: { items: [record], coverage: [], conflicts: [] },
} as unknown as TaskResponderInput;

/** Share one exact stock-read fixture; each route still owns its search spy,
 * selected provider, permission port and source reopening assertions. */
export function singlePersonalPossibilityEvidence(
  item: EvidenceItem,
  chunk: EvidenceChunk,
): NonNullable<RagConversationRunOptions['loadCurrentEvidence']> {
  return async () => ({
    batch: {
      items: [item],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: [item.sourceId],
          returnedCount: 1,
          resultLimit: 1,
          gaps: [],
          truncated: false,
        },
      ],
      conflicts: [],
    },
    chunks: [chunk],
  });
}

export function syntheticClaudeContextCatalog(modelId: string) {
  return {
    catalogModel: {
      id: modelId,
      displayName: 'Claude',
      reportOutputMaximum: 12_345,
    },
    credentialCurrent: () => true,
  };
}
