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
  'onboarding.sync.titleCombined': '건강 앱 기록과 캘린더 일정을 가져올까요?',
  'onboarding.sync.titleCalendarOnly': '캘린더 일정을 자동으로 확인할까요?',
  'onboarding.sync.description':
    '건강 앱에 있는 기록을 오롯으로 가져와요. 앱을 열 때마다 새 기록을 확인해요.',
  'onboarding.sync.descriptionCombined':
    '건강 앱에 있는 기록을 오롯으로 가져오고, 캘린더의 예정된 일정을 일정 화면에 보여 줘요. 앱을 열 때마다 새로 확인해요.',
  'onboarding.sync.descriptionCalendarOnly':
    '캘린더의 예정된 일정을 일정 화면에 보여 줘요. 앱을 열 때마다 새로 확인해요.',
  'onboarding.sync.groupHealth': '건강 앱',
  'onboarding.sync.groupCalendar': '캘린더',
  'onboarding.sync.calendarItem': '캘린더 일정',
  'onboarding.sync.selectionSummary': '선택한 항목 {selected} / {total}',
  'onboarding.sync.calendarNote':
    'iOS는 일정을 읽을 때 캘린더 전체 접근을 요구해요. 오롯은 캘린더를 수정하거나 삭제하지 않아요.',
  'onboarding.sync.aiClassificationNote':
    '병원 일정을 AI로 분류하는 기능은 여기서 시작하지 않아요. AI 모델을 설정한 뒤 직접 시작할 수 있어요.',
  'onboarding.sync.permissionHint':
    '다음 화면에서 iOS가 읽기 권한을 물어봐요. 설정 > 건강 데이터에서 언제든 바꿀 수 있어요.',
  'onboarding.sync.permissionHintCombined':
    '다음 화면에서 iOS가 건강 앱 읽기 권한과 캘린더 접근을 차례로 물어봐요. 설정 > 건강 데이터와 설정 > 권한에서 언제든 바꿀 수 있어요.',
  'onboarding.sync.permissionHintCalendarOnly':
    '다음 화면에서 iOS가 캘린더 접근을 물어봐요. 설정 > 권한에서 언제든 바꿀 수 있어요.',
  'onboarding.sync.emptySelectionHint': '가져올 기록을 하나 이상 골라 주세요.',
  'onboarding.sync.emptySelectionHintCombined': '항목을 하나 이상 골라 주세요.',
  'onboarding.sync.enable': '동기화 켜기',
  'onboarding.sync.later': '나중에 하기',
  'onboarding.sync.saveFailed':
    '선택한 자동 동기화 설정을 저장하지 못했어요. 다시 시도해 주세요.',
  'onboarding.sync.retryable': '설정은 저장했지만 동기화하지 못했어요.',
  'onboarding.sync.savingAnnouncement': '설정 저장 중',
  'onboarding.sync.progressRingLabel': '기록 동기화 중',
  'onboarding.sync.progressRingPreparingLabel': '기록 동기화 준비 중',
  'onboarding.sync.progressRingCompletedLabel': '기록 동기화 완료',
  'onboarding.sync.progressRingPartialFailureLabel': '기록 동기화 일부 실패',
  'onboarding.sync.progressTitle': '기록을 동기화하고 있어요',
  'onboarding.sync.progressPreparing': '준비하고 있어요',
  'onboarding.sync.progressCount': '{total}개 중 {completed}개 완료',
  'onboarding.sync.progressNote': '기록이 많으면 시간이 걸릴 수 있어요.',
  'onboarding.sync.startWithoutWaiting': '기다리지 않고 시작하기',
  'onboarding.sync.startWithoutWaitingHint':
    '동기화는 계속돼요. 설정 > 동기화에서 확인할 수 있어요.',
  'onboarding.sync.slowNote':
    '기록이 많아 시간이 더 걸리고 있어요. 먼저 시작해도 동기화는 계속돼요.',
  'onboarding.sync.slowHint': '설정 > 동기화에서 확인할 수 있어요.',
  'onboarding.sync.enterApp': '앱으로 들어가기',
  'onboarding.sync.completedTitle': '동기화를 마쳤어요',
  'onboarding.sync.partialFailureTitle': '동기화를 마치지 못했어요',
  'onboarding.sync.partialFailureMessage':
    '일부 항목을 동기화하지 못했어요. 다음에 앱을 열 때 다시 시도해요.',
} as const;
