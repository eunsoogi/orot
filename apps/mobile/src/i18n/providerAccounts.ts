import { apiKeyProvidersKo } from './apiKeyProviders';

/** Korean catalog entries for provider selection and account management. */
export const providerAccountsKo = {
  'provider.accounts.status.checking': '확인 중',
  'provider.accounts.status.connected': '연결됨',
  'provider.accounts.status.disconnected': '연결 안 됨',
  'provider.accounts.status.unavailable': '확인할 수 없음',
  'provider.accounts.rowLabel': '{name}, {status}',
  ...apiKeyProvidersKo,
  'provider.pcc.unsupportedOS': 'PCC는 iOS 27 이상에서 사용할 수 있어요.',
  'provider.pcc.entitlementRequired': '사용 승인을 받지 못했어요.',
  'provider.pcc.quotaExceeded':
    'Apple의 일일 PCC 사용 한도에 도달했어요. 한도가 초기화된 후 다시 시도해 주세요.',
  'provider.pcc.unavailable':
    'Apple PCC를 현재 사용할 수 없어요. 다른 AI로 자동 전환하지 않아요.',
  'provider.pcc.privacy':
    '질문과 선택한 기록이 Apple의 Private Cloud Compute 서버로 전송돼 처리돼요. 기기 내 처리가 아니며 인터넷 연결과 Apple의 사용 한도가 적용돼요. 전송할 내용을 확인한 뒤 선택해 주세요.',
  'provider.pcc.processing': 'Private Cloud Compute에서 처리',
  'provider.pcc.recipient': 'Apple Private Cloud Compute',
  'provider.apple.available':
    '이 기기에서 Apple Intelligence를 사용할 수 있어요.',
  'provider.apple.disabled': '설정에서 Apple Intelligence를 켜 주세요.',
  'provider.apple.modelNotReady': 'Apple Intelligence 모델을 준비하고 있어요.',
  'provider.apple.unavailable': 'Apple Intelligence를 현재 사용할 수 없어요.',
  'provider.apple.unsupportedDevice':
    '이 기기에서는 Apple Intelligence를 사용할 수 없어요.',
  'provider.apple.unsupportedLanguage': '현재 한국어를 지원하지 않아요.',
  'provider.apple.generationFailed':
    '질문을 만들지 못했어요. 다시 시도해 주세요.',
  'provider.selection.title': '추천에 사용할 AI 선택',
  'provider.selection.rowTitle': '사용할 AI',
  'provider.selection.rowPrompt': 'AI 선택하기',
  'provider.selection.rowLoading': '선택한 AI를 확인하고 있어요…',
  'provider.selection.rowSavedPendingLabel':
    '저장된 선택: {model}. 사용 가능 여부를 확인하고 있어요.',
  'provider.selection.rowSavedUnverifiedLabel':
    '저장된 선택: {model}. 사용 가능 여부는 확인하지 않았어요.',
  'provider.selection.rowOpenSettings': '모델 설정 열기',
  'provider.selection.rowUnavailable': '선택한 AI를 확인할 수 없어요.',
  'provider.selection.rowHint': '추천에 사용할 제공자와 모델을 선택합니다.',
  'provider.selection.introduction':
    '사용할 AI를 직접 선택하세요. 선택한 AI를 사용할 수 없으면 다른 AI로 자동 전환하지 않아요.',
  'provider.selection.selectPrompt':
    '아직 AI를 선택하지 않았어요. 사용할 AI를 직접 골라 주세요.',
  'provider.selection.unavailableSelection':
    '이전에 선택한 AI를 사용할 수 없어요. 자동으로 다른 AI를 고르지 않았습니다.',
  'provider.selection.selectedPrefix': '현재 선택:',
  'settings.providerSummary':
    '이미지를 지원하는 모델은 하루 요약, 진료 질문, 질환 가능성에 필요한 대화 사진을 그대로 사용해요. 기기 내 모델은 이 기기에서만 처리하고 외부 모델은 해당 용도로 전송이 허용된 경우에만 사진을 받아요.',
  'provider.selection.onDeviceHeading': '기기 내 처리',
  'provider.selection.onDevicePrivacy':
    '질문과 선택한 기록은 기기에서 처리돼요. 이미지 입력을 지원하면 하루 요약, 진료 질문, 질환 가능성에 필요한 대화 사진도 이 기기에서만 처리해요. Apple Intelligence 사용 가능 여부는 기기와 언어 설정에 따라 달라질 수 있어요.',
  'provider.selection.remoteHeading': 'OpenAI로 선택한 내용 전송',
  'provider.selection.remotePrivacy':
    '질문과 직접 선택한 기록이 OpenAI로 전송돼 처리돼요. 전송할 기록을 확인하고 OpenAI 서비스 정책을 확인해 주세요.',
  'provider.selection.capabilitiesSummary': '지원 기능',
  'provider.selection.noDeclaredCapabilities': '지원 정보 없음',
  'provider.selection.capability.audio': '음성 입력',
  'provider.selection.capability.image': '이미지 입력',
  'provider.selection.capability.text': '텍스트 입력',
  'provider.selection.capability.streaming': '실시간 응답',
  'provider.selection.capability.structuredOutput': '구조화된 응답',
  'provider.selection.capability.toolCalling': '도구 호출',
  'provider.selection.unsupportedCapabilities':
    '이 AI는 추천 흐름에 필요한 기능을 지원하지 않아 선택할 수 없어요.',
  'provider.selection.storageLoadError': '저장된 AI 선택을 불러오지 못했어요.',
  'provider.selection.photoConsentSaveError':
    'AI 선택은 저장했지만 식단 사진 전송 동의를 저장하지 못했어요. 다시 시도해 주세요.',
  'provider.selection.storageSaveError':
    'AI 선택을 저장하지 못했어요. 다시 시도해 주세요.',
  'provider.selection.saveInProgressTitle': 'AI 선택을 저장하고 있어요',
  'provider.selection.saveInProgressMessage':
    '저장이 끝날 때까지 이 화면을 유지해 주세요.',
  'provider.selection.saveInProgressConfirm': '확인',
  'provider.selection.confirmApple': '이 기기에서 처리하도록 선택',
  'provider.selection.cancel': '취소',
  'provider.selection.unavailableProvider': '현재 사용할 수 없어요.',
  'provider.selection.appleStatusError':
    'Apple Intelligence 상태를 확인하지 못했어요.',
  'provider.selection.appleDisabled':
    '기기 설정에서 Apple Intelligence를 켜 주세요.',
  'provider.selection.appleModelNotReady':
    'Apple Intelligence 모델을 준비하고 있어요.',
  'provider.selection.appleRequiresNewerSystem':
    'Apple Intelligence는 iOS 26.4 이상에서 사용할 수 있어요.',
  'provider.selection.appleUnavailable':
    'Apple Intelligence를 현재 사용할 수 없어요.',
  'provider.selection.appleUnsupportedDevice':
    '이 기기에서는 Apple Intelligence를 사용할 수 없어요.',
  'provider.selection.appleUnsupportedLanguage':
    '현재 언어 설정에서는 Apple Intelligence를 사용할 수 없어요.',
  'provider.selection.chatGPTAccountRequired':
    'ChatGPT 계정과 사용 가능한 모델을 확인해야 선택할 수 있어요.',
  'provider.selection.chatGPTAccountReadError':
    'ChatGPT 로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'provider.selection.chatGPTNoLinkedAccounts': '연결된 ChatGPT 계정이 없어요.',
  'provider.selection.chatGPTAccountsConnected':
    'ChatGPT 계정 {count}개 연결됨',
  'provider.selection.chatGPTAccountsOverview':
    'ChatGPT 계정 {connected}개 연결, 로그인 필요 {signInRequired}개, 권한 확인 {missingScope}개',
  'provider.selection.chatGPTNoAccounts':
    'ChatGPT 계정을 연결하면 모델 목록을 확인할 수 있어요.',
  'provider.selection.chatGPTAccountSignedIn': '저장된 ChatGPT 계정이에요.',
  'provider.selection.chatGPTAccountName': 'ChatGPT 계정 {accountNumber}',
  'provider.selection.chatGPTAccountSignedOut':
    '다시 로그인해야 사용할 수 있어요.',
  'provider.selection.chatGPTAccountMissingScope':
    'ChatGPT 직접 사용 권한이 없어 다시 로그인해 권한을 확인해야 해요.',
  'provider.selection.chatGPTChooseAccount':
    '사용할 ChatGPT 계정을 먼저 골라 주세요.',
  'provider.selection.chatGPTSignIn': 'ChatGPT 로그인',
  'provider.selection.chatGPTReauthorize': 'ChatGPT 다시 로그인',
  'provider.selection.chatGPTLoadModels': '선택한 계정의 모델 목록 불러오기',
  'provider.selection.chatGPTCancelLogin': 'ChatGPT 로그인 취소',
  'provider.selection.chatGPTChecking': 'ChatGPT 계정 상태를 확인하고 있어요.',
  'provider.selection.chatGPTLoginSuccess':
    '로그인을 확인했어요. 모델 목록을 확인하려면 다시 눌러 주세요.',
  'provider.selection.chatGPTSignOutAccount':
    'ChatGPT 계정 {accountNumber} 로그아웃',
  'provider.selection.chatGPTSigningOut':
    'ChatGPT 계정 {accountNumber} 로그아웃 중…',
  'provider.selection.chatGPTSignOutRemoteConfirmed':
    'ChatGPT 계정 {accountNumber}의 앱 저장 인증 정보를 삭제했고 갱신 토큰 폐기를 확인했어요. 브라우저 세션 상태는 확인되지 않아요.',
  'provider.selection.chatGPTSignOutLocalOnly':
    'ChatGPT 계정 {accountNumber}의 앱 저장 인증 정보를 삭제했어요. 원격 토큰 폐기는 확인되지 않아 서비스 로그인 상태는 알 수 없어요.',
  'provider.selection.chatGPTSignOutFailed':
    'ChatGPT 계정 {accountNumber} 로그아웃을 완료하지 못했어요. 앱 저장 인증 정보가 남아 있을 수 있어요. 다시 시도해 주세요.',
  'provider.selection.chatGPTModelsLoaded': 'ChatGPT 모델 목록을 확인했어요.',
  'provider.selection.chatGPTModelsUnavailable':
    'ChatGPT 모델 목록을 확인하지 못했어요. 로그인 상태와 권한을 확인해 주세요.',
  'provider.selection.chatGPTLoginCancelled': 'ChatGPT 로그인을 취소했어요.',
} as const;
