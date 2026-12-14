/** Static recovery for closed Conversation failure codes. */
export const conversationFailureKo = {
  'ragConversation.preflight.localAttachmentsUnsupported':
    '선택한 모델로 첨부를 보낼 수 없어요. 첨부를 빼거나 지원하는 모델을 직접 선택해 주세요.',
  'ragConversation.failureAuthentication':
    '선택한 AI 서비스의 계정 연결을 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureRateLimited':
    'AI 서비스가 요청을 잠시 제한했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.failureProviderConfiguration':
    '선택한 AI 서비스 설정을 확인하거나 다른 제공자를 선택해 주세요.',
  'ragConversation.failureProviderRefused':
    '선택한 AI 서비스가 이 요청에 답하지 않았어요. 질문을 바꿔 다시 시도해 주세요.',
  'ragConversation.failureProviderUnavailable':
    '선택한 AI 서비스를 사용할 수 없어요. 계정이나 연결 상태를 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureRequiredEvidenceTool':
    '답변에 필요한 자료를 확인하지 못했어요. 질문을 다시 보내 주세요.',
  'ragConversation.failureProviderResponseMalformed':
    '앱이 AI 답변 형식을 해석하지 못했어요. 다시 시도해 주세요.',
  'ragConversation.failureConsentRequired':
    '이 요청에 필요한 처리 동의를 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureCancelled':
    '답변 생성을 중지했어요. 초안을 다시 보내면 이어서 시도할 수 있어요.',
  'ragConversation.failureRetrieval':
    '저장된 기록을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.failureValidation':
    '답변을 확인하지 못해 표시하지 않았어요. 질문을 바꾸거나 다시 시도해 주세요.',
  'ragConversation.failureStaleEvidence':
    '기록이 변경되어 답변을 확인하지 못했어요. 다시 시도해 주세요.',
  'ragConversation.failureVisitNoAppointment':
    '진료 예약을 확인할 수 없어요. 일정에서 예정된 진료를 확인하고 다시 시도해 주세요.',
  'ragConversation.failureVisitSavedUnavailable':
    '저장된 진료 질문을 확인하지 못했어요. 다시 불러온 뒤 시도해 주세요.',
  'ragConversation.failureBudget':
    '질문을 한 번에 처리하지 못했어요. 질문을 나누어 다시 시도해 주세요.',
  'ragConversation.possibilityContextLimit':
    '이번 요청은 기기에서 한 번에 처리할 수 있는 범위를 넘었어요. 채팅에서 확인할 기간이나 증상을 좁혀 다시 요청해 주세요.',
} as const;
