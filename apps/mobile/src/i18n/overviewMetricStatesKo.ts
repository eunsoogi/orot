// One specific reason per At a Glance metric card; never a value or judgement.
export const overviewMetricStatesKo = {
  'overview.heartPanelEmpty': '최근 심박수 기록이 없어요.',
  'overview.metricStepsUnassigned':
    '저장된 걸음수는 있지만 날짜별로 표시할 수 없어요.',
  'overview.metricChartWindowEmpty': '최근 7일에는 기록이 없어요.',
  'overview.metricPartialError': '일부 건강 기록을 불러오지 못했어요.',
  'overview.workoutHeartUnavailable': '운동 기록에 접근할 수 없어요.',
  // A failed row keeps its title; the panel names the failure once.
  'overview.heartRowFailedMark': '—',
  'overview.heartRowFailedLabel': '불러오지 못함',
  'overview.heartPrimaryFailedLabel': '{metric}, 불러오지 못함',
} as const;
