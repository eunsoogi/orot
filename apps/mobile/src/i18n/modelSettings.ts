import { disclosureGroupsKo } from './disclosureGroupsKo';

const mealRecords =
  '하루 요약과 진료 질문에 필요한 식단 기록(식사 시각, 끼니, 메뉴 이름)을 글로만 보내요.';

/** App-owned model settings copy; privacy and billing notices retain their original meaning. */
export const modelSettingsKo = {
  ...disclosureGroupsKo,
  'settings.externalProviders': '외부 제공자',
  'settings.featureModels': '기능별 모델',
  'settings.assistantTools': '도구',
  'modelSettings.apiCatalogFailed':
    '모델 목록을 불러오지 못했어요. 새로고침해 주세요.',
  'modelSettings.apiCatalogReconnect':
    '모델 목록을 불러오지 못했어요. 계정 설정에서 API 키를 확인하고 다시 연결해 주세요.',
  'modelSettings.apiCatalogSavedUnavailable':
    '저장한 모델이 현재 목록에 없어요. 기존 선택은 그대로 유지됩니다.',
  'modelSettings.searchConsentLoading': '저장된 검색 동의를 확인하고 있어요.',
  'modelSettings.searchConsentUnavailable':
    '저장된 검색 동의를 확인하지 못했어요. 취소한 뒤 다시 시도해 주세요.',
  'modelSettings.consentJointConversationWebTitle':
    '대화 모델 및 공개 웹검색 동의',
  'modelSettings.consentJointCalendarTitle': '대화 및 일정 분류 AI 동의',
  'modelSettings.consentJointCalendarWebTitle':
    '대화, 외부 검색 및 일정 분류 AI 동의',
  'modelSettings.consentJointCalendar':
    '일정 분류는 {recipient}의 {model}로 처리합니다. 진료 관련성을 분류하기 위해 캘린더 일정 제목과 시간만 전송합니다. 일정 분류를 시작할 때마다 다시 묻지 않습니다.',
  'modelSettings.consentJointWeb':
    '{recipient}의 공개 웹검색에는 앱이 정한 일반 공개 주제의 검색어만 보냅니다. 이 검색 요청에는 건강 기록, 대화 원문, 개인 식별정보를 보내지 않습니다.',
  'modelSettings.consentWeb':
    '{recipient}에 공개 웹 검색용으로 검토된 검색어를 보내는 데 별도로 계속 동의합니다.',
  'modelSettings.consentMedical':
    'Europe PMC에 의학 문헌 검색어를 보내는 데 별도로 계속 동의합니다. 건강 기록 원문이나 대화 전체는 보내지 않습니다.',
  'modelSettings.consentJointMedical':
    'Europe PMC에는 의학 문헌 검색어만 전송합니다. 건강 기록 원문이나 대화 전체를 검색 요청에 첨부하지 않습니다.',
  'modelSettings.consentJointConversationMedicalTitle':
    '대화 모델 및 외부 검색 동의',
  'modelSettings.consentMedicalTitle': '의학 문헌 검색 동의',
  'modelSettings.saveWithoutNewSearchConsent': '새 검색 동의 없이 저장',
  'modelSettings.consentRecipient': '전송받는 곳: {recipient}',
  'modelSettings.consentMealRecordsTitle': '식단 기록 공유',
  'modelSettings.consentMealRecords': `${mealRecords} 이 권한으로는 식단 사진이나 대화 사진을 보내지 않아요.`,
  // Beside the consent for meal photos below, which these records do not rule out.
  'modelSettings.consentMealRecordsBesidePhotos': mealRecords,
  'modelSettings.consentMealMenuPhotos':
    '식사를 등록할 때와 식사 화면에서 메뉴 찾기를 누를 때, 그 식사의 사진 전부를 {recipient}의 {model}로 보내 메뉴 이름을 찾아요. 사진에 보이는 사람, 장소, 글자도 함께 전송돼요. 위치 정보는 지우고 보내요. 시각, 인원, 건강 기록, 다른 대화는 보내지 않아요. 사진이 많으면 여러 번 나눠 분석하며, 선택한 모델에 따라 이용료가 늘 수 있어요. 등록할 때 자동으로 보내는 것은 식단 설정에서 끌 수 있어요.',
  'modelSettings.consentDayPhotos':
    '이날 사진 분류를 누르면 고른 날짜에 찍은 사진의 축소본과 음식 여부를 묻는 질문을 {recipient}의 {model}로 보내요. 음식이 아닌 사진도 포함돼요. 사진 속 사람, 장소, 글자도 전송돼요. 위치 정보는 지우고 긴 변 512px 이하로 줄여요. 이용료가 발생할 수 있어요.',
  'modelSettings.consentMealPhotosAction': '식단 사진 전송 동의하기',
  'modelSettings.consentAnalysisPhotos':
    '하루 요약, 진료 질문, 질환 가능성을 새로 만들 때 해당 기간에 대화로 보낸 사진 중 필요한 사진을 {recipient}의 {model}로 자동 전송합니다. 이미지 입력을 지원할 때만 대화에 보냈던 사진을 그대로 사용하며, 당시 질문과 답변은 함께 보내지 않습니다. 사진에 보이는 건강 정보도 전송될 수 있습니다.',
  'modelSettings.consentConversationData':
    '대화와 보고서 생성에 필요한 질문, 선택한 건강 기록, 검토한 기억, 이전 대화, 생성 결과, 진료 예약과 질문, 녹음 전사문, 사진에서 읽은 텍스트, 일정 계획 및 검색 결과를 전송합니다. 사진 보관함에서 원본을 다시 가져오지 않습니다.',
  'modelSettings.consentDailySummaryData':
    '하루 요약을 만들 때 가져온 진료 문서의 제목, 날짜, 본문에서 읽은 텍스트도 {recipient}의 {model}로 전송합니다. 그날 기록과 연결된 검토한 기억, 저장한 AI 요약, 저장한 대화 답변, 저장한 조사 결과는 내용 없이 연결 여부와 시각만 전송합니다.',
  'modelSettings.dailySummaryUpgradeTitle': '하루 요약에 쓰는 자료 추가 동의',
  'modelSettings.dailySummaryUpgradeNote':
    '동의하지 않아도 하루 요약은 지금 범위로 만들어요. 나중에 모델 설정에서 동의할 수 있어요.',
  'modelSettings.dailySummaryUpgradeApprove': '동의하고 요약하기',
  'modelSettings.dailySummaryUpgradeDecline': '동의 없이 요약하기',
  'modelSettings.consentCalendarData':
    '일정의 진료 관련성을 분류하기 위해 캘린더 일정 제목과 시간을 전송합니다.',
  'modelSettings.consentVoiceData':
    '선택한 음성 모델로 통화할 때 건강정보를 포함해 말한 실시간 음성과 대화 내용, 요청한 대화 AI의 답변을 전송합니다. 원본 기록, 사진, 이전 채팅은 직접 보내지 않습니다. 도구 호출 모델에 동의하면 그 모델이 기록에서 찾은 결과를 이 통화에서 말할 수 있습니다. 별도 API 사용료가 발생할 수 있습니다. 통화 내용은 임시 표시되며 검증된 의료기록으로 자동 저장되지 않습니다. 시스템 통화가 연결되면 다른 앱을 사용하는 동안에도 계속되며 종료하거나 마이크를 끌 때까지 답변 중에도 듣습니다. 마이크 접근과 기록 변경 등 별도 행동 승인은 유지됩니다.',
  'modelSettings.liveVoiceConsentTitle': 'OpenAI Live 음성 대화에 동의할까요?',
  'modelSettings.liveVoiceConsentScope':
    '통화 중 말한 음성과 이 통화의 대화만 전송해요.',
  'modelSettings.liveVoiceConsentNotice':
    '같은 계정과 모델로 음성 대화를 시작할 때 다시 묻지 않아요. 모델 설정에서 동의를 변경할 수 있어요.',
  'modelSettings.liveVoiceModelTab': '음성 모델',
  'modelSettings.liveResponsesTitle': '도구 호출 모델',
  'modelSettings.liveResponsesDescription':
    '음성 대화 모델과 별도로 이 통화의 도구 요청을 처리해요. gpt-6-luna를 권장해요.',
  'modelSettings.saveToolModel': '저장',
  'modelSettings.liveResponsesCatalogEmpty':
    '이 계정에서 사용할 수 있는 도구 호출 모델이 없어요.',
  'modelSettings.liveVoiceConsentUnavailable':
    '음성 대화 동의 상태를 확인하지 못했어요. 설정을 닫았다가 다시 열어 주세요.',
  'modelSettings.liveVoiceConsentRequiredLabel': '음성 대화 동의 필요',
  'modelSettings.liveVoiceConsentRequired':
    '이 음성 모델로 대화하려면 보내는 정보를 확인하고 다시 동의해 주세요.',
  'modelSettings.liveToolsConsentRequiredLabel': '음성 대화 도구 동의 필요',
  'modelSettings.liveToolsConsentRequired':
    '음성 대화는 지금처럼 쓸 수 있어요.\n통화 중 기록을 찾으려면 보내는 정보를 확인하고 동의해 주세요.',
  'modelSettings.liveToolsReviewAction': '보내는 정보 확인',
  'modelSettings.liveToolsReviewRefreshRequired':
    '모델을 새로고침한 뒤 보내는 정보를 확인할 수 있어요.',
  'modelSettings.liveToolsReviewHint':
    '두 번 탭하면 보내는 정보를 보고 동의할 수 있어요.',
  'modelSettings.voicePairReviewDeclined':
    '동의하지 않아 저장하지 않았어요. 지금 쓰는 음성 설정은 그대로예요.',
  'modelSettings.liveResponsesSelectVoice':
    '도구 호출 모델을 사용하려면 먼저 OpenAI API 음성 모델을 적용해 주세요.',
  'modelSettings.liveResponsesUnavailable':
    '음성 대화 도구 설정을 확인하지 못했어요. 설정을 닫았다가 다시 열어 주세요.',
  'modelSettings.liveConversationAudioTransmission':
    '{recipient}의 {model}에는 음성 대화 중 말한 소리와 이 통화의 대화만 보냅니다.',
  'modelSettings.liveConversationToolsTransmission':
    '음성 대화에서 같은 대화 도구를 쓸 때, 이 통화에 필요한 질문과 대화 내용, 선택한 건강 기록, 가져온 의료 문서에서 읽은 텍스트, 녹음 전사문, 검토한 기억, 이전 대화, 생성 결과, 저장해 둔 연구 자료, 진료 예약과 캘린더 일정 제목, 진료 기록과 요약, 진료에서 받은 답 및 통화 중 새로 찾은 검색 결과를 전송합니다.\n원본 사진과 파일은 전송하지 않습니다. 검색어는 모델 설정의 별도 공개 검색 동의에 따라 전송합니다. 공개 웹검색에 동의하면 해당 제공자의 검색 서비스로, 의학 문헌 검색에 동의하면 Europe PMC로 해당 검색어를 전송합니다.\n기록의 저장, 수정, 삭제는 별도 행동 승인 없이 실행하지 않습니다.',
  'modelSettings.liveResponsesConsentTitle':
    '음성 대화에 OpenAI Responses를 사용할까요?',
  'modelSettings.liveResponsesConsentNotice':
    '기존 OpenAI API 계정을 사용하며 음성 통화와 별도로 API 사용료가 발생할 수 있어요. 모든 외부 전송 동의는 기능별 모델의 통합 동의에서 한 번에 지울 수 있어요.',
  'modelSettings.liveVoiceUnselected': '선택',
  'modelSettings.voiceChooseSpeechToSave': '저장할 음성 모델을 선택해 주세요.',
  'modelSettings.voiceChooseToolToSave':
    '저장할 도구 호출 모델을 선택해 주세요.',
  'modelSettings.liveVoicePreferenceLoading': '음성 설정을 불러오는 중이에요.',
  'modelSettings.liveVoicePreferenceUnavailable':
    '저장된 음성 설정을 사용할 수 없어요.',
  'modelSettings.liveVoiceLanguage': '목소리 언어',
  'modelSettings.liveVoiceName': '목소리',
  'modelSettings.liveVoiceSavedLabel': '저장된 목소리: {voice}',
  'modelSettings.liveVoicePreferenceSaveFailed':
    '음성 설정을 저장하지 못했어요.',
  'modelSettings.liveVoiceLegacyCurrent': '기존 OpenAI 음성 설정 (전환 필요)',
  'modelSettings.liveVoiceUnavailableNoFallback':
    'GPT-Live-1.1로 연결할 수 없어요. 기존 음성 모델로 자동 전환하지 않아요.',
  'modelSettings.liveVoiceLanguageAutomatic': '자동',
  'modelSettings.liveVoiceDefaultVoice': '기본값 (Marin)',
  'modelSettings.liveVoiceNoeul': '노을 (한국어)',
  'modelSettings.liveVoiceQuartz': 'Quartz (호주 영어)',
  'modelSettings.liveVoiceLegacyTitle': '음성 모델 변경 필요',
  'modelSettings.liveVoiceLegacyAction':
    '음성 설정에서 GPT-Live-1.1을 선택해 주세요.',
  'modelSettings.liveVoiceLanguageKorean': '한국어',
  'modelSettings.liveVoiceLanguageEnglish': '영어',
  'modelSettings.liveVoiceLanguagePortuguese': '포르투갈어',
  'modelSettings.liveVoiceLanguageGerman': '독일어',
  'modelSettings.liveVoiceLanguageFrench': '프랑스어',
  'modelSettings.liveVoiceLanguageHindi': '힌디어',
  'modelSettings.liveVoiceLanguageJapanese': '일본어',
  'modelSettings.consentContinuing':
    '모델 선택을 확인하면 이 계정과 모델의 위 전송 범위에 계속 동의합니다. 같은 범위의 새 기록도 포함하며 채팅이나 통화마다 다시 묻지 않습니다. 모델 설정에서 철회할 수 있고 계정, 모델 또는 전송 범위가 바뀌면 다시 동의해야 합니다. 공개 검색의 별도 수신자에게는 이 동의가 적용되지 않습니다.',

  'modelSettings.decisionsUnavailable':
    '이 앱에서 OpenAI API 분류 모델을 사용할 수 없어요.',
  'modelSettings.photoSupported': '사진 분류 가능',
  'modelSettings.calendarOnly': '일정만',
  'modelSettings.featureConversation': '대화',
  'modelSettings.featureCalendar': '일정 분류',
  'modelSettings.featureDiet': '식단 분류',
  'modelSettings.featureMenu': '메뉴 분류',
  'modelSettings.featureVoice': '음성',
  'modelSettings.featureProvider': '제공자',
  'modelSettings.featureModel': '모델',
  'modelSettings.featureNotSelected': '선택 안 함',
  'modelSettings.applePccChoice': 'Apple Intelligence (Private Cloud Compute)',
  'modelSettings.calendarTab': '분류 모델',
  'modelSettings.calendarPurpose':
    '캘린더 일정과 식단 사진을 분류할 모델이에요. 대화 모델은 바뀌지 않아요.',
  'modelSettings.calendarUnselected': '분류 모델을 선택해 주세요.',
  'modelSettings.apiUsageCost':
    '이 모델을 사용하면 별도 OpenAI API 사용료가 청구돼요.',
  'modelSettings.decisionsNotice':
    'OpenAI API의 Decisions 모델만 표시해요. API 사용료는 별도로 청구돼요.',
  'modelSettings.noDecisionModels':
    '이 계정에서 확인된 지원 Decisions 모델이 없어요.',

  'modelSettings.confirmLanguage': '저장',
  'modelSettings.languageTab': '대화 모델',
  'modelSettings.voiceTab': '음성 모델',
  'modelSettings.languageTitle': 'AI 선택',
  'modelSettings.languagePrompt': '질문에 답할 AI를 선택해 주세요.',
  'modelSettings.localProcessing': '기기 안에서 처리',
  'modelSettings.logoutConfirmation':
    '이 계정에서 로그아웃할까요? 저장된 기록은 유지됩니다.',
  'modelSettings.cancel': '취소',
  'modelSettings.logout': '로그아웃',
  'modelSettings.refreshModels': '모델 새로고침',
  'modelSettings.refreshProviderModels': '{provider} 모델 새로고침',
  'modelSettings.chatgptAccount': 'ChatGPT 계정 관리',
  'modelSettings.manageAccount': '계정 관리',
  'modelSettings.refreshVoice': '음성 모델 새로고침',
  'modelSettings.confirmVoice': '저장',
  'modelSettings.modelNameUnknown': '모델 이름을 확인할 수 없어요.',
  'modelSettings.canonicalLiveHealth': '대화와 같은 건강 기록 도구',
  'modelSettings.canonicalLiveHealthOn': '사용',
  'modelSettings.canonicalLiveHealthOff': '사용 안 함',
  'modelSettings.canonicalLiveHealthConsentTitle':
    'Live에서 건강 기록 도구 사용',
  'modelSettings.canonicalLiveHealthConsentScope':
    '이 설정을 켜면 Live가 대화 탭과 같은 건강 기록 도구를 요청할 수 있어요. 요청할 때마다 기록 조회와 결과 전송을 따로 확인해요.',
  'modelSettings.canonicalLiveHealthConsentNotice':
    '전송을 승인하면 보여드린 건강 기록 결과만 선택한 OpenAI 도구 모델에 보내요. 이 설정만으로 기록을 조회하거나 전송하지 않아요.',
  'modelSettings.canonicalLiveHealthSaveError':
    '건강 기록 도구 설정을 저장하지 못했어요.',
  'modelSettings.currentSelection': '현재 선택:',
  'modelSettings.voiceConsent':
    '통화를 시작할 때 마이크 사용과 OpenAI로의 음성 전송에 별도로 동의해야 합니다. 설정 저장만으로 키를 확인하거나 음성을 전송하지 않습니다.',
  'modelSettings.voiceUnavailable':
    '이 빌드에는 Realtime 통화 기능이 없어 설정만 저장할 수 있습니다. 통화를 시작할 수 없으며, 기기 내 처리로 자동 전환하지 않습니다.',
  'modelSettings.disconnectApi': 'OpenAI API 연결 해제',
  'modelSettings.voiceReadFailed':
    '음성 설정을 읽지 못했습니다. 화면을 다시 열어 주세요.',
  'modelSettings.voiceSaved':
    '음성 설정을 저장했습니다. 통화는 대화 화면에서 별도로 시작해 주세요.',
  'modelSettings.voiceSaveFailed':
    '저장하지 못했습니다. API 모드에는 모델과 API 키가 필요합니다.',
  'modelSettings.accessError': 'API 인증 또는 모델 접근 권한을 확인해 주세요.',
  'modelSettings.rateLimitError':
    '요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  'modelSettings.networkError': '네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
  'modelSettings.accountChanged':
    '연결 계정이 변경되었습니다. 목록을 다시 불러와 주세요.',
  'modelSettings.checkingAccount': '연결 계정을 확인하고 있습니다.',
  'modelSettings.refreshAccountModels':
    '이 API 계정의 모델 목록을 새로고침해 주세요.',
  'modelSettings.registerApiKey':
    '연결된 계정에서 OpenAI API 키를 등록해 주세요.',
  'modelSettings.accountReadFailed':
    '계정을 읽지 못했습니다. 화면을 다시 열어 주세요.',
  'modelSettings.loadingModels': '이 API 계정의 모델을 불러오고 있습니다.',
  'modelSettings.modelListNotice':
    '현재 API 계정에서 조회한 목록입니다. 통화 권한과 잔액, 실제 세션 사용 가능 여부는 별도로 확인됩니다.',
  'modelSettings.noSupportedVoice':
    '이 계정에서 사용할 수 있는 GPT-Live-1.1을 찾지 못했어요.',
  'modelSettings.modelLoadFailed':
    '모델 목록을 불러오지 못했습니다. 다시 시도해 주세요.',
  'modelSettings.voiceChanged': '음성 모델이 변경되었습니다',
  'modelSettings.voiceRestart':
    '선택한 음성 모델로 다시 시작해 주세요. OpenAI Live를 기기 내 음성으로 대신 실행하지 않아요.',
  'modelSettings.appleVoice': 'Apple 시스템 음성',
  'modelSettings.appleVoiceDescription':
    '기기 내 음성 인식과 합성. 언어와 기기 지원이 필요하며 답변은 선택한 대화 AI가 만듭니다.',
  'modelSettings.realtimeDescription':
    'OpenAI Realtime API 음성 입출력. 네트워크와 별도 API 계정이 필요합니다.',
  'modelSettings.subscriptionNotice':
    '이 계정에서 조회한 대화 모델입니다. OpenAI API 연결과 별개이며 구독에 API 사용 요금이나 크레딧이 포함되지는 않습니다.',
  'modelSettings.localVoiceNotice':
    '기기 내 처리: 음성 인식과 읽어주기는 기기에서 실행합니다. 인식된 텍스트는 선택한 대화 AI에 기존 동의 절차로 전달될 수 있습니다.',
  'modelSettings.staleModels':
    '이 API 계정의 이전 조회 목록입니다. 최신 목록이 아니므로 새로고침 후 선택해 주세요.',
  'modelSettings.listPrivacy':
    '목록 조회는 음성이나 대화 내용을 보내지 않으며 통화를 시작하지 않습니다.',
  'modelSettings.apiPrivacy':
    'API 처리에는 음성과 대화 내용의 OpenAI 전송 및 API 사용 요금이 발생할 수 있습니다. ChatGPT 로그인과 API 키는 별개입니다. 이용 가능한 크레딧은 API 계정에서 확인하세요.',
  'modelSettings.selectedAiPrefix': '선택한 AI',
  'modelSettings.savedModelUnavailable':
    '저장된 모델 {model}의 현재 사용 가능 여부를 확인하지 못했습니다. 선택은 유지되며 다른 모델로 자동 전환하지 않습니다.',
} as const;
