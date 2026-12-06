/** Korean catalog entries for Claude and Gemini API-key connections. Placeholders name
 * the provider from the shared registry, so copy never branches on a vendor. */
export const apiKeyProvidersKo = {
  'apiKeyProvider.keyConnected': '키가 연결돼 있어요',
  'apiKeyProvider.keyDisconnected': '연결된 키가 없어요',
  'apiKeyProvider.apiKey': '{provider} 키',
  'apiKeyProvider.enterKey': 'API 키 입력',
  'apiKeyProvider.replaceKey': '새 API 키 입력',
  'apiKeyProvider.connect': '확인하고 연결',
  'apiKeyProvider.checking': '키를 확인하고 있어요…',
  'apiKeyProvider.connected':
    '{provider}에 연결했어요. 사용할 수 있는 모델 {count}개를 찾았어요.',
  'apiKeyProvider.refresh': '연결 다시 확인',
  'apiKeyProvider.editKey': '{provider} 키 수정',
  'apiKeyProvider.disconnect': '{provider} 연결 해제',
  'apiKeyProvider.cancel': '취소',
  'apiKeyProvider.disconnected':
    '{provider} 연결을 해제하고 저장된 키를 지웠어요.',
  'apiKeyProvider.readFailed': '저장된 키 상태를 읽지 못했어요.',
  'apiKeyProvider.saveFailed': '키를 저장하거나 지우지 못했어요.',
  'apiKeyProvider.error.invalid-key':
    '키가 올바르지 않거나 만료됐어요. 키를 다시 확인해 주세요.',
  'apiKeyProvider.error.permission': '이 키에는 모델을 사용할 권한이 없어요.',
  'apiKeyProvider.error.quota':
    '사용 한도나 결제 상태 때문에 요청이 거절됐어요.',
  'apiKeyProvider.error.rate-limited':
    '요청 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.',
  'apiKeyProvider.error.network':
    '네트워크에 연결하지 못했어요. 연결 상태를 확인해 주세요.',
  'apiKeyProvider.error.unavailable':
    '서비스가 일시적으로 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.',
  'apiKeyProvider.error.invalid-request': '서비스가 요청을 거절했어요.',
  'apiKeyProvider.error.malformed': '서비스 응답을 해석하지 못했어요.',
  'apiKeyProvider.error.cancelled': '확인을 취소했어요.',
  'apiKeyProvider.recipientNotice':
    '이 연결의 모델을 선택하면 질문과 선택한 건강 기록이 {recipient}로 전송돼요. 전송 전에 따로 동의를 받고, 다른 제공자나 다른 키로 바꾸면 다시 동의를 받아요.',
  'apiKeyProvider.billing':
    '{product} 구독 요금제로는 연결할 수 없고 API 키만 사용할 수 있어요. 사용료는 {billingEntity}에서 키 소유자에게 따로 청구해요.',
  'apiKeyProvider.savingPrivacy':
    '키는 이 기기의 키체인에만 저장되고 백업·내보내기·진단 기록에 포함되지 않아요.',
  'apiKeyProvider.supported': '지원: 텍스트 대화, 구조화 출력, 도구 호출',
  'apiKeyProvider.unsupported': '미지원: {features}',
  'apiKeyProvider.feature.streaming': '실시간 스트리밍',
  'apiKeyProvider.feature.imageInput': '사진 입력',
  'apiKeyProvider.feature.voice': '음성 대화',
  'apiKeyProvider.feature.calendarClassification': '일정 분류',
  'apiKeyProvider.feature.publicWebSearch': '공개 웹 검색',
  'apiKeyProvider.paidRegionNotice':
    '유럽경제지역(EEA), 스위스, 영국에서는 결제 계정이 연결된 유료 API만 사용할 수 있어요.',
  'apiKeyProvider.selectionPrivacy':
    '질문과 직접 선택한 기록이 {recipient}로 전송돼 처리돼요. 전송할 기록을 확인하고 해당 서비스 정책을 확인해 주세요.',
  'apiKeyProvider.usageCost':
    '이 모델을 사용하면 {billingEntity}에서 별도 API 사용료가 청구돼요.',
  'apiKeyProvider.docs': '{provider} 공식 문서',
} as const;
