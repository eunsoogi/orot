import { generatedMaterialTitles } from './generatedMaterialTitles';

/** One copy structure for every At a Glance report widget: an empty state
 * states the fact and what can be made, loading and read failure name the
 * widget's saved artifact, and the action uses the widget title's noun. */
export const overviewWidgetStatesKo = {
  'overview.widget.visit.empty': '아직 만든 진료 질문이 없어요.',
  'overview.widget.visit.recentHealthEmpty':
    '최근 30일의 건강 기록에서 진료 질문에 쓸 근거를 찾지 못했어요.',
  'overview.widget.visit.creating': '만드는 중',
  'overview.widget.visit.creatingEmpty':
    '다음 진료에 가져갈 질문을 만들고 있어요.',
  'overview.widget.visit.noSupportedTopic':
    '이번 기록에서 진료 때 물어볼 만한 질문을 찾지 못했어요.',
  'overview.widget.visit.answerUnverified':
    '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.',
  'overview.widget.visit.recordsUnread':
    '건강 기록을 읽지 못해 진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  'overview.widget.visit.failureUnknown':
    '진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  'overview.widget.visit.failureRefused':
    '선택한 AI 서비스가 이 요청에 답하지 않았어요. 다시 시도하거나 AI 모델을 바꿔 보세요.',
  'overview.widget.visit.failureRequiredToolMissing':
    '진료 질문에 필요한 자료를 확인하지 못했어요. 다시 시도해 주세요.',
  'overview.widget.visit.failureOutputLength':
    'AI 답변이 길이 한도에 도달해 진료 질문을 완성하지 못했어요. 다시 시도해 주세요.',
  'overview.widget.visit.interruptedProtectedData':
    '보호된 데이터에 접근할 수 없어 멈췄어요. 기기 잠금을 해제한 뒤 다시 시도해 주세요.',
  'overview.widget.visit.interruptedOther':
    '진료 질문 만들기가 중단됐어요. 앱을 연 상태에서 다시 시도해 주세요.',
  'overview.widget.visit.draftNotStored':
    '이 초안을 기기에 저장하지 못했어요. 앱을 닫으면 사라질 수 있어요.',
  'overview.widget.visit.loading': '저장한 진료 질문을 확인하고 있어요.',
  'overview.widget.visit.error': '저장한 진료 질문을 불러오지 못했어요.',
  'overview.widget.visit.create': `${generatedMaterialTitles.visit_questions} 만들기`,
  'overview.widget.daily.empty': '아직 오늘의 일일 요약이 없어요.',
  'overview.widget.daily.loading': '저장한 일일 보고서를 확인하고 있어요.',
  'overview.widget.daily.error': '저장한 일일 보고서를 불러오지 못했어요.',
  'overview.widget.daily.create': `${generatedMaterialTitles.daily_report} 만들기`,
  'overview.widget.possibility.empty':
    '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
  'overview.widget.possibility.loading':
    '저장한 질병 가능성 보고서를 확인하고 있어요.',
  'overview.widget.possibility.error':
    '저장한 질병 가능성 보고서를 불러오지 못했어요.',
  'overview.widget.possibility.evidenceDeleted':
    '분석에 사용한 기록이 삭제되어 이 결과를 더 이상 표시하지 않아요.',
  'overview.widget.possibility.linkedMaterialDeleted':
    '연결된 자료가 삭제되어 이 결과를 더 이상 표시하지 않아요.',
  'overview.widget.possibility.conversationHidden':
    '이 분석이 나온 대화가 삭제되어 결과를 표시하지 않아요.',
  'overview.widget.possibility.create': `${generatedMaterialTitles.possibilities} 만들기`,
  'overview.widget.archiveUnconfirmed':
    '저장한 분석이 있는지 아직 확인하지 못했어요.',
  'overview.widget.possibility.generating':
    '건강 기록을 바탕으로 질병 가능성을 분석하고 있어요.',
  // Verified disabled causes use the same words on every widget.
  'overview.widget.blocked.model':
    '사용할 모델을 확인하지 못해 지금은 만들 수 없어요.',
  'overview.widget.blocked.restore':
    '대화를 불러오지 못해 지금은 만들 수 없어요.',
  'overview.widget.blocked.connection':
    '대화 연결을 다시 확인하면 만들 수 있어요.',
  'overview.widget.blocked.saving':
    '대화를 다시 저장하고 있어요. 끝나면 만들 수 있어요.',
  'overview.widget.blocked.unsaved':
    '저장하지 못한 대화가 있어요. 다시 저장하면 만들 수 있어요.',
  'overview.widget.recover.retry': '다시 시도',
  'overview.widget.recover.save': '다시 저장',
  // The At a Glance sections outside the report widgets use the same tone.
  'overview.nextVisitLoading': '예정된 진료를 확인하고 있어요.',
  'overview.recentChangesError':
    '비교할 기록을 불러오지 못했어요. 아래 ‘내 건강 한눈에’에서 다시 불러올 수 있어요.',
  'overview.metricLoading': '최근 기록을 확인하고 있어요.',
  'overview.metricLoadingLabel': '{metric} 최근 기록을 확인하고 있어요.',
} as const;
