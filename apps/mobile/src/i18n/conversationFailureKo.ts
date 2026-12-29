/** Static recovery for closed Conversation failure codes. */
export const conversationFailureKo = {
  'ragConversation.failureAuthentication':
    '선택한 AI 서비스의 계정 연결을 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureRateLimited':
    'AI 서비스가 요청을 잠시 제한했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.failureProviderCatalogRefresh':
    '선택한 AI 모델의 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.failureProviderConfiguration':
    '선택한 AI 서비스 설정을 확인하거나 다른 제공자를 선택해 주세요.',
  'ragConversation.failureProviderRefused':
    '선택한 AI 서비스가 이 요청에 답하지 않았어요. 질문을 바꿔 다시 시도해 주세요.',
  'ragConversation.failureProviderUnavailable':
    '선택한 AI 서비스를 사용할 수 없어요. 계정이나 연결 상태를 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureProviderInternal':
    'AI 서비스에서 일시적인 오류가 발생했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.possibilityPhotoUnavailable':
    '이전 대화 사진은 확인하지 못해 나머지 기록을 바탕으로 정리했어요.',
  'ragConversation.dismissError': '오류 안내 닫기',
  'ragConversation.closeNotice': '닫기',
  'ragConversation.possibilityNewRequestFailedNotice':
    '새 분석 요청을 완료하지 못했어요. 이전 보고서는 그대로 유지됩니다.',
  'ragConversation.failureRequiredEvidenceTool':
    '답변에 필요한 자료를 확인하지 못했어요. 질문을 다시 보내 주세요.',
  'ragConversation.failureOutputLength':
    'AI 답변이 길이 한도에 도달해 보고서를 완성하지 못했어요.',
  'ragConversation.failureProviderResponseMalformed':
    '앱이 AI 답변 형식을 해석하지 못했어요. 다시 시도해 주세요.',
  'ragConversation.failureConsentRequired':
    '이 요청에 필요한 처리 동의를 확인한 뒤 다시 시도해 주세요.',
  'ragConversation.failureOverseasTransferUnselected':
    '국외 이전 동의를 선택하지 않아 보내지 않았어요. 설정의 기능별 모델에 있는 통합 동의에서 선택한 뒤 다시 시도해 주세요.',
  'ragConversation.failureCancelled':
    '답변 생성을 중지했어요. 초안을 다시 보내면 이어서 시도할 수 있어요.',
  'ragConversation.failureRetrieval':
    '저장된 기록을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'ragConversation.failurePossibilityConversationOnly':
    '질병 가능성 보고서는 만들어지지 않았어요. 답변은 대화에 남겼어요.',
  'ragConversation.failureValidation':
    '답변을 확인하지 못해 표시하지 않았어요. 질문을 바꾸거나 다시 시도해 주세요.',
  'ragConversation.failureStaleEvidence':
    '기록이 변경되어 답변을 확인하지 못했어요. 다시 시도해 주세요.',
  'ragConversation.failureVisitNoAppointment':
    '진료 예약을 확인할 수 없어요. 일정에서 예정된 진료를 확인하고 다시 시도해 주세요.',
  'ragConversation.failureVisitSavedUnavailable':
    '저장된 진료 질문을 확인하지 못했어요. 다시 불러온 뒤 시도해 주세요.',
  'ragConversation.failureBudget': '요청을 처리하는 중 한도에 도달했어요.',
  'ragConversation.possibilityContextLimit':
    '이 요청은 선택한 모델이 한 번에 처리할 수 있는 범위를 넘었어요.',
} as const;
