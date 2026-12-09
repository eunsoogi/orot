/** First-run onboarding copy. Avoid promises the app cannot keep: with consent,
 * questions can reach an AI provider and the database can be backed up. */
export const onboardingKo = {
  'onboarding.stepLabel': '{total}단계 중 {current}단계',
  'onboarding.stepCount': '{current} / {total}',
  'onboarding.welcome.title': '환영합니다',
  'onboarding.welcome.body':
    '오롯은 흩어진 건강 기록을 한곳에 모아 진료 준비를 도와요.',
  'onboarding.welcome.disclaimer':
    '기록은 이 기기의 암호화된 저장소에 보관해요. 오롯은 진단이나 처방을 하지 않아요.',
  'onboarding.welcome.start': '시작하기',
  'onboarding.sync.title': '건강 앱 기록을 자동으로 가져올까요?',
  'onboarding.sync.description':
    '건강 앱에 있는 기록을 오롯으로 가져와요. 앱을 열 때마다 새 기록을 확인해요.',
  'onboarding.sync.selectionSummary': '선택한 항목 {selected} / {total}',
  'onboarding.sync.permissionHint':
    '다음 화면에서 iOS가 읽기 권한을 물어봐요. 설정 > 건강 데이터에서 언제든 바꿀 수 있어요.',
  'onboarding.sync.emptySelectionHint': '가져올 기록을 하나 이상 골라 주세요.',
  'onboarding.sync.enable': '동기화 켜기',
  'onboarding.sync.later': '나중에 하기',
  'onboarding.sync.saveFailed':
    '선택한 자동 동기화 설정을 저장하지 못했어요. 다시 시도해 주세요.',
  'onboarding.sync.retryable': '설정은 저장했지만 동기화하지 못했어요.',
  'onboarding.sync.savingAnnouncement': '설정 저장 중',
} as const;
