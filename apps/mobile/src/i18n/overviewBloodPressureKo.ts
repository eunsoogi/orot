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
  'overview.bloodPressure.changeBothUp':
    '수축기 {systolic}, 이완기 {diastolic} mmHg 높아졌어요',
  'overview.bloodPressure.changeBothDown':
    '수축기 {systolic}, 이완기 {diastolic} mmHg 낮아졌어요',
  'overview.bloodPressure.changeUpDown':
    '수축기는 {systolic} mmHg 높아지고 이완기는 {diastolic} mmHg 낮아졌어요',
  'overview.bloodPressure.changeDownUp':
    '수축기는 {systolic} mmHg 낮아지고 이완기는 {diastolic} mmHg 높아졌어요',
  'overview.bloodPressure.changeSystolicUp':
    '수축기는 {systolic} mmHg 높아지고 이완기는 비슷해요',
  'overview.bloodPressure.changeSystolicDown':
    '수축기는 {systolic} mmHg 낮아지고 이완기는 비슷해요',
  'overview.bloodPressure.changeDiastolicUp':
    '수축기는 비슷하고 이완기는 {diastolic} mmHg 높아졌어요',
  'overview.bloodPressure.changeDiastolicDown':
    '수축기는 비슷하고 이완기는 {diastolic} mmHg 낮아졌어요',
  'overview.bloodPressure.compareDevices':
    '혈압은 측정 기기가 달라 비교하지 않았어요.',
  'overview.bloodPressure.compareUnavailable':
    '혈압은 비교할 수 있는 기록이 충분하지 않아요.',
  'chart.bloodPressure.day':
    '{date} · 수축기 평균 {systolic} · 이완기 평균 {diastolic} mmHg · 측정 {count}회',
  'chart.bloodPressure.dayRange':
    '{date} · 수축기 평균 {systolic} ({systolicMinimum}–{systolicMaximum}) · 이완기 평균 {diastolic} ({diastolicMinimum}–{diastolicMaximum}) mmHg · 측정 {count}회',
  'chart.bloodPressure.missing': '{date} · 기록 없음',
} as const;
