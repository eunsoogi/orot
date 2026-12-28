/** Korean catalog entries for API-key accounts. Placeholders name the provider from
 * the shared card description, so copy never branches on a vendor. */
export const apiKeyProvidersKo = {
  'apiKeyProvider.apiKey': '{provider} 키',
  'apiKeyProvider.editKey': '{provider} 키 수정',
  'apiKeyProvider.disconnect': '{provider} 연결 해제',
  'apiKeyProvider.saveFailed': '키를 저장하거나 지우지 못했어요.',
  'apiKeyProvider.error.invalid-key':
    '키가 올바르지 않거나 만료됐어요. 키를 다시 확인해 주세요.',
  'apiKeyProvider.error.invalid-key-format':
    '키 형식이 올바르지 않아요. 키를 다시 확인해 주세요.',
  'apiKeyProvider.error.permission': '이 키에는 모델을 사용할 권한이 없어요.',
  'apiKeyProvider.error.workspace-required':
    '조직 키의 기본 워크스페이스를 확인하지 못했어요. 입력한 키는 저장하지 않았어요.',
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
  'apiKeyProvider.feature.streaming': '실시간 스트리밍',
  'apiKeyProvider.feature.imageInput': '사진 입력',
  'apiKeyProvider.feature.voice': '음성 대화',
  'apiKeyProvider.feature.calendarClassification': '일정 분류',
  'apiKeyProvider.feature.publicWebSearch': '공개 웹 검색',
  'apiKeyProvider.selectionPrivacy':
    '질문과 직접 선택한 기록이 {recipient}로 전송돼 처리돼요. 전송할 기록을 확인하고 해당 서비스 정책을 확인해 주세요.',
  'apiKeyProvider.noticeLabel': '주의',
  'apiKeyProvider.usageCost':
    '이 모델을 사용하면 {billingEntity}에서 별도 API 사용료가 청구돼요.',
  // Shared account card: one status word, actions, and one-line disclosures.
  'apiKeyCard.connected': '연결됨',
  'apiKeyCard.disconnected': '연결 안 됨',
  'apiKeyCard.checking': '확인 중…',
  'apiKeyCard.saving': '저장 중…',
  'apiKeyCard.readFailed': '상태를 읽지 못했어요',
  'apiKeyCard.reopen': '화면을 다시 열어 주세요.',
  'apiKeyCard.placeholder': 'API 키 입력',
  'apiKeyCard.connect': '연결',
  'apiKeyCard.cancel': '취소',
  'apiKeyCard.manage': '연결 관리',
  'apiKeyCard.accountInfo': '{provider} 계정 정보',
  'apiKeyCard.keyPage': '키 발급 페이지',
  'apiKeyCard.keyPageHint': '앱 밖에서 {provider} 페이지를 열어요',
  'apiKeyCard.linkFailed': '페이지를 열지 못했어요. 다시 눌러 주세요.',
  'apiKeyCard.recipient':
    '모델을 고르면 그 기능에 필요한 내용이 {recipient}로 전송돼요. 보내기 전에 동의를 받아요.',
  // Issuance guides describe the existing one-key connection, not a reporting grant.
  'apiKeyCard.openAIKeyIssuance':
    '키 발급 페이지에서 사용할 프로젝트의 일반 API 키를 발급해 주세요. Admin API 키는 AI에 사용할 수 없어요. 일반 키로 조직 전체 사용량과 크레딧을 조회할 수 없어 공식 사용량 페이지에서 확인해 주세요.',
  'apiKeyCard.billingProjectKeyGuide':
    '키 발급 페이지에서 사용할 결제 프로젝트에 연결된 모델 호출용 API 키를 발급해 주세요. 이 키만으로 앱에서 프로젝트 전체 사용량과 크레딧을 조회할 수 없어요. 사용량은 Google AI Studio에서 확인해 주세요.',
  'apiKeyCard.unsupported': '{features}에는 아직 쓸 수 없어요.',
  // Distinguish Console owner selection, workspace vs organization key scope, and
  // analytics reporting permission. Never require a new key, broader privileges, or
  // an admin credential when an existing inference key already works.
  'apiKeyCard.organizationKeyGuide':
    '이미 모델이 동작하는 API 키는 그대로 쓸 수 있어요. 새 키를 만들거나 관리자 키·추가 권한을 요청할 필요는 없어요. 콘솔의 계정 소유자 선택은 키 범위 설정이 아니며, 계정마다 조직 범위 선택이 없거나 워크스페이스 전용 키만 발급될 수 있어요. 앱 안의 실제 API 비용은 조직 범위 키에 조회 권한이 있을 때만 기본 워크스페이스 기준으로 표시되며 크레딧 잔액과는 별개예요. 앱에서 확인할 수 없으면 공식 사용량·결제 페이지에서 확인해 주세요.',
  'apiKeyCard.paidRegion':
    '유럽경제지역, 스위스, 영국에서는 결제 계정이 연결된 유료 API만 쓸 수 있어요.',
  // Keep both free-tier keys side by side: the confirmation copy holds every fact of
  // the card copy, so one must never change without the other.
  'apiKeyCard.freeTier':
    '무료 등급 키로 보낸 내용은 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. 건강 기록에는 결제 계정이 연결된 키를 써 주세요.',
  'apiKeyProvider.selectionFreeTier':
    '무료 등급 키를 쓰면 이 모델로 보내는 내용을 Google이 서비스 개선에 쓰고 사람이 읽을 수도 있어요. Google 약관은 무료 등급에 민감한 정보를 보내지 말라고 해요. 결제 계정이 연결된 키인지 먼저 확인해 주세요.',
  // The one line of the caution above where the consent folds its full text.
  'apiKeyProvider.selectionFreeTierLine':
    '무료 등급 키로 보낸 내용은 Google이 읽고 쓸 수 있어요.',
  'apiKeyCard.billing':
    '{product} 구독과 별개로 {billingEntity}에서 API 사용료가 청구될 수 있어요.',
} as const;
