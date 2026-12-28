import { generatedReportCopy } from '../generatedReports/text';
import { t } from './index';

/**
 * Shared Korean copy for single-answer, ended-call, saved-research, and
 * whole-conversation deletion flows. Reuses existing Records and Conversation
 * labels where they already exist.
 */
const commonParagraph =
  '다른 답변이나 자막, 따로 저장한 결과와 기억에 같은 내용이 남을 수 있어요. AI는 삭제한 자료를 바탕으로 만든 결과와 기억을 다시 사용하지 않아요.';

const withCommon = (lead: string) => `${lead}\n\n${commonParagraph}`;

export const conversationDeletionCopy = {
  commonParagraph,
  cancel: generatedReportCopy.catalogRemoveCancel,
  confirmDelete: generatedReportCopy.catalogRemove,
  close: generatedReportCopy.close,
  failedMaterial: generatedReportCopy.catalogRemoveFailed,
  failedConversation: () => t('ragConversation.conversation.deleteFailed'),
  activeWorkBlocked: '진행 중인 작업이 끝난 뒤 삭제할 수 있어요.',
  scopeChanged: '삭제할 내용이 바뀌었어요. 다시 확인해 주세요.',
  unavailableMaterial: generatedReportCopy.unavailable,
  researchSectionTitle: () => t('dailyReport.link.research'),
  researchEmpty: '저장한 조사 결과가 없어요.',
  researchLoadFailed: generatedReportCopy.failed,
  researchOpen: '열기',

  answerAction: '답변 삭제',
  answerPlainBody: withCommon(
    '이 답변을 영구 삭제해요. 저장한 답변 목록에서도 사라져요. 내가 보낸 메시지는 남아요.',
  ),
  answerTurnWholeBody: withCommon(
    '이 답변과 이 차례에 함께 저장된 메시지·사진·첨부 사본을 영구 삭제해요. 저장한 답변 목록에서도 사라지고, 다른 차례나 기록에 따로 등록한 자료는 남아요.',
  ),
  /** Shared single-answer confirmation copy for hidden visit-question answers. */
  visitQuestionPlainBody: withCommon(
    '이 답변을 영구 삭제해요. 따로 저장한 진료 질문과 직접 작성한 답변은 남아요. 내가 보낸 메시지는 남아요.',
  ),
  visitQuestionTurnWholeBody: withCommon(
    '이 답변과 이 차례에 함께 저장된 메시지·사진·첨부 사본을 영구 삭제해요. 따로 저장한 진료 질문과 직접 작성한 답변, 다른 차례나 기록에 따로 등록한 자료는 남아요.',
  ),

  callAction: '통화 삭제',
  callBody: withCommon(
    '이 통화 기록과 나와 AI의 자막을 영구 삭제해요. 통화 중 따로 저장한 답변은 남아요.',
  ),

  researchAction: '조사 결과 삭제',
  researchBody: withCommon(
    '이 조사 결과를 영구 삭제해요. 대화에 보낸 메시지와 답변은 남아요.',
  ),

  sessionAction: '이 대화 전체 삭제',
  sessionPreviewTitle: '삭제할 대화',
  sessionPreviewEmpty: '삭제할 항목이 없어요.',
  sessionBody: withCommon(
    '이 대화에서 주고받은 메시지와 대화 첨부 사본, 대화 속 답변과 보고서, 통화 기록과 자막, 따로 저장한 통화 답변, 이 대화에서 저장한 조사 결과를 영구 삭제해요. 다른 대화와 기록에 따로 저장된 요약·문서, 저장한 진료 질문은 남아요.',
  ),
} as const;
