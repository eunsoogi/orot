/** Section titles describe evidence roles, never an overall normal/abnormal verdict. */
export const dailyReportAnalysisKo = {
  'dailyReport.link.title': '오늘의 보고서에 연결된 자료를 확인할까요?',
  'dailyReport.link.titleStep': '연결된 자료 확인 ({current}/{max})',
  'dailyReport.link.detail':
    '{source}에서 오늘 기록과 같은 출처를 확인해요. 이 기기에서 이번 보고서에만 연결 여부와 시각을 사용하며, 원문과 허용 기록은 보고서에 저장하지 않아요. 허용하면 선택한 건강 기록과 출처만 저장되고 AI 해석 문구는 보고서에 저장되지 않아요. 건너뛰면 남은 연결 확인을 묻지 않고 바로 보고서를 만들어요. 생성 중 취소하면 허용도 끝나요.',
  'dailyReport.link.allow': '이번만 허용',
  'dailyReport.link.deny': '건너뛰기',
  'dailyReport.link.memory': '검토한 기억',
  'dailyReport.link.summary': '저장한 AI 요약',
  'dailyReport.link.conversation': '저장한 대화 답변',
  'dailyReport.link.research': '저장한 조사 결과',
  'dailyReport.link.personalSource': '이전 결과에 연결된 개인 기록',
  'dailyReport.link.memorySource': '이전 결과에 연결된 기억',
  'dailyReport.interpretation.heartDuringWorkout':
    '심박을 측정한 시각({point})은 기록된 운동 구간({start}–{end})에 들어 있어요.',
  'dailyReport.meal.loggedNutrition':
    '오늘 기록한 식단에서 확인된 합계는 {listed}이에요.',
  'dailyReport.meal.majorContribution':
    '이 중 {nutrient} {amount}은 {slot} 기록에서 왔어요.',
  'dailyReport.focus.takeaway': '오늘의 핵심',
  'dailyReport.focus.change': '먼저 살펴볼 신호',
  'dailyReport.focus.similar': '평소와 비슷한 점',
  'dailyReport.focus.gap': '판단하기에 기록이 부족한 점',
  'dailyReport.focus.observation': '함께 볼 기록',
  'dailyReport.analysis.measuredStepInterval':
    '이 측정 구간({minutes}분)에 {count}걸음이 기록됐어요. 하루 합계는 아니에요.',
  'dailyReport.focus.follow_up': '내일 해 볼 일',
  // Headings already persisted in older saved chat answers; parse-only.
  'dailyReport.focus.legacyChange': '눈여겨볼 변화와 예외',
  'dailyReport.focus.legacyFollowUp': '다음에 확인할 일',
  'dailyReport.assessment.usual':
    '확인한 기록에서 먼저 살펴볼 변화는 찾지 못했어요. 오늘 {similar} 기록은 최근 같은 출처의 관측 범위 안에 있어 평소 흐름과 비슷해 보여요.',
  'dailyReport.assessment.similarBrief':
    '{similar} 기록은 최근 같은 출처의 관측 범위 안이라 평소 흐름과 비슷해 보여요.',
  'dailyReport.assessment.limitUncompared':
    '{metrics} 기록은 평소와 비교하는 지표가 아니어서 오늘 값만으로 많고 적음을 판단하지 않았어요.',
  'dailyReport.assessment.limitGap':
    '{missing} 기록은 비교할 같은 출처의 최근 기록이 부족해 판단하지 않았어요.',
  'dailyReport.assessment.bloodPressure': '혈압',
  'dailyReport.assessment.sleep': '수면',
  'dailyReport.assessment.uncomparedMeaning':
    '{observation} 쉬는 중인지, 움직이거나 식사한 뒤인지에 따라 달라지는 값이라 측정 상황이 함께 있어야 값의 의미를 해석할 수 있어요.',
  'dailyReport.sleep.conflictSource': '한 출처의 수면 기록',
  'dailyReport.sleep.conflictDeviceModel': '{model} 모델로 표시된 수면 기록',
  'dailyReport.assessment.sleepConflictMeaning':
    '{source}에서 깨어 있음과 수면 구간이 겹쳐, 오늘 수면 시간은 확정하지 않았어요.',
  'dailyReport.assessment.sleepMeaning':
    '{duration} 수면으로 기록된 구간만 합친 시간이라, 잠든 때부터 깬 때까지 빠진 구간이 있으면 실제보다 짧게 보일 수 있어요.',
  'dailyReport.assessment.insufficient':
    '오늘 기록만으로는 평소와 비슷한지 판단하기 어려워요. 비교할 같은 출처의 최근 {missing} 기록이 부족해요.',
  'dailyReport.assessment.uncompared':
    '오늘 {metrics} 기록에서 먼저 살펴볼 신호는 찾지 못했어요. 이 지표는 평소 기록과 비교하지 않아 오늘 측정값만 정리했어요.',
  'dailyReport.assessment.noComparableMeasurement':
    '오늘 확인한 기록에는 체중, 혈압, 안정 시 심박처럼 평소와 비교할 수 있는 측정이 없어, 평소와 비슷한지 판단하기 어려워요.',
  'dailyReport.assessment.gap':
    '{observation} 비교할 같은 출처의 최근 {concept} 기록이 부족해 평소와 비슷한지는 판단하지 않았어요.',
  'dailyReport.tomorrow.doseRecord':
    '내일은 복약할 때마다 바로 복용 여부를 기록해 보세요. 누락이나 확인되지 않은 회차가 이어지는지 알 수 있어요.',
  'dailyReport.tomorrow.recheck':
    '내일 오늘과 비슷한 시간과 조건에서 {concept} 측정을 한 번 더 해 보세요. 최근 범위보다 {direction} 기록이 이어지는지 확인할 수 있어요.',
  'dailyReport.tomorrow.higher': '높은',
  'dailyReport.tomorrow.lower': '낮은',
  'dailyReport.tomorrow.oneSource':
    '내일 {concept} 측정은 한 기기로 같은 조건에서 해 보세요. 오늘처럼 기록이 서로 엇갈리는지 확인할 수 있어요.',
  'dailyReport.tomorrow.buildHistory':
    '내일도 오늘과 비슷한 시간에 같은 기기로 {concept} 측정을 기록해 보세요. 같은 출처의 기록이 며칠 쌓이면 평소와 비교할 수 있어요.',
  'dailyReport.tomorrow.keepTracking':
    '내일도 비슷한 시간에 같은 기기로 {concept} 측정을 기록해 보세요. 최근 범위 안에 계속 머무는지 확인할 수 있어요.',
  'dailyReport.tomorrow.noteContext':
    '내일 {concept} 측정 때 쉬는 중인지, 움직이거나 식사한 뒤인지 함께 적어 보세요. 값이 달라질 때 이유를 구분하는 데 도움이 돼요.',
  'dailyReport.tomorrow.sleepConflict':
    '내일 아침 같은 출처의 수면 기록에서 깨어 있음과 수면 구간이 다시 겹치는지 확인해 보세요. 겹침이 이어지면 그 출처의 수면 기록 설정을 점검해 보세요.',
  'dailyReport.tomorrow.sleepGaps':
    '내일 아침 수면 기록에 잠든 때부터 깬 때까지 빠진 구간이 없는지 확인해 보세요. 오늘 수면 시간은 기록된 구간만 합친 값이에요.',
  'dailyReport.analysis.routineTakeaway':
    '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.',
  'dailyReport.analysis.point': '기록된 {metric} 측정값은 {min} {unit}이에요.',
  'dailyReport.analysis.range':
    '{metric} 기록은 {min}~{max} {unit} 범위였어요.',
  'dailyReport.analysis.ongoingCoverage':
    '증상 자료에는 이전에 시작되어 지속 중으로 기록된 항목도 포함돼요. 오늘 새로 발생한 증상 수나 현재 상태 확인을 뜻하지 않아요.',

  'dailyReport.analysis.priorActiveSymptoms':
    '이전에 시작된 {symptoms} 증상은 지속 중으로 기록되어 있어요.',
  'dailyReport.analysis.activeSymptoms':
    '확인한 기록에는 {symptoms} 증상이 지속 중 상태로 남아 있어요.',

  'dailyReport.analysis.sampling':
    '자료 종류별 용량 한도 안에서 최근 기록과 지표, 출처별 표본을 골랐고, 매우 높은 혈압은 먼저 포함했어요. 빠진 기록이 있으며 하루 전체의 분포나 정상 여부를 뜻하지 않아요.',

  'dailyReport.analysis.model': '기록을 종합한 AI 해석과 실천 안내',
  'dailyReport.analysis.modelActionEvidence':
    'AI가 바로 앞의 안내를 선택할 때 함께 참고한 기록이에요.',
  'dailyReport.analysis.generated': 'AI 해석: {text}',
  'dailyReport.analysis.modelCaution':
    '아래 해석은 AI가 연결한 내용으로, 인용이 있어도 의학적 정확성이 보장되는 것은 아니에요. 진단이나 약 변경의 근거로 삼지 말고 위의 안전 안내와 원본 기록을 함께 확인해 주세요.',

  'dailyReport.analysis.scope':
    '이 보고서는 오늘 확인한 기록을 해석하고, 비교 가능한 과거 기록이 있을 때 함께 살펴봐요. 먼저 확인할 내용과 실천 안내부터 읽어 주세요. 빠진 기록과 개인 상황이 있어 건강 전체의 정상 여부나 진단을 확정하는 보고서는 아니에요.',
  'dailyReport.analysis.priority': '먼저 확인할 건강 신호와 실천',
  'dailyReport.analysis.actions': '복약과 진료에서 챙길 일',
  'dailyReport.analysis.history': '평소 기록과 함께 본 변화',
  'dailyReport.analysis.patterns': '오늘 기록의 흐름',
  'dailyReport.analysis.limits': '이 보고서로 판단할 수 없는 부분',
  'dailyReport.analysis.plans': '캘린더에서 참고할 계획',
} as const;
