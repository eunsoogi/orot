// Values and changes only: no stage, judgement, threshold or advice wording.
export const overviewBloodPressureKo = {
  'overview.metricBloodPressure': '혈압',
  'overview.bloodPressure.measuredAt': '{timestamp} 측정',
  'overview.bloodPressure.emptyUnpaired':
    '함께 잰 수축기·이완기 기록이 없어요. 한 항목만 있는 기록은 기록 탭에서 볼 수 있어요.',
  'overview.bloodPressure.readingLabel':
    '수축기 {systolic}, 이완기 {diastolic} mmHg',
  'overview.bloodPressure.summaryLabel':
    '{title}. {date} 마지막 측정. {reading}. {time}.',
  'chart.bloodPressure.day':
    '{date} · 수축기 평균 {systolic} · 이완기 평균 {diastolic} mmHg · 측정 {count}회',
  'chart.bloodPressure.dayRange':
    '{date} · 수축기 평균 {systolic} ({systolicMinimum}–{systolicMaximum}) · 이완기 평균 {diastolic} ({diastolicMinimum}–{diastolicMaximum}) mmHg · 측정 {count}회',
  'chart.bloodPressure.missing': '{date} · 기록 없음',
} as const;
