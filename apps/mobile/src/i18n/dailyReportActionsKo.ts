/** Evidence-led actions never infer attendance, adherence, or a cause from proximity. */
export const dailyReportActionsKo = {
  'dailyReport.overview.analyze': '분석하기',
  'dailyReport.overview.analyzing': '분석 중',
  'dailyReport.overview.details': '자세히 보기',
  'dailyReport.overview.regenerate': '다시 분석하기',
  'dailyReport.overview.noRecords':
    '분석하려면 앱에 저장된 건강 기록이 필요해요.',
  'dailyReport.overview.noRecordsToday':
    '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.',
  'dailyReport.overview.connect': '건강 데이터 연결',
  'dailyReport.overview.closeDetails': '‹ 한눈에',
  'dailyReport.overview.detailSubtitle': '{date} {name}의 분석',
  'dailyReport.overview.detailSources': '기록 출처',
  'dailyReport.overview.generationFailed': '일일 요약을 완료하지 못했어요.',
  'dailyReport.overview.runningBody': '오늘의 건강 기록을 분석하고 있어요.',
  'dailyReport.baseline.title': '최근 28일 개인 비교',
  'dailyReport.baseline.perMinute': '회/분',
  'dailyReport.baseline.higher': '높아요',
  'dailyReport.baseline.lower': '낮아요',
  'dailyReport.baseline.equal': '같아요',
  'dailyReport.baseline.focusComparison':
    '오늘 보고서의 {concept} 중앙값({today} {unit})은 비교 가능한 과거 {days}일의 일별 중앙값 범위({low}~{high} {unit})보다 {direction}.',
  'dailyReport.baseline.withinObservedRange':
    '오늘 기록의 {concept} 중앙값({today} {unit})은 같은 출처의 과거 관측 {days}일 범위({low}~{high} {unit}, 일별 중앙값)에 들어요.',
  'dailyReport.baseline.limit':
    '최근 28일 중 접근 가능한 관측일만 비교했어요. 미측정일, 다른 기기, 단위, 누적량은 채워 넣지 않았어요.',
  'dailyReport.baseline.modelComparison':
    '{concept}: 오늘 중앙값 {today} {unit}은 최근 28일 중 같은 출처에서 관측된 {days}일의 기준 중앙값 {baseline} {unit}과 비교해 {direction}.',
  'dailyReport.baseline.comparison':
    '{concept}: 이번 보고서에 포함된 오늘 측정값의 중앙값 {today} {unit}은 최근 28일 중 관측된 {days}일의 일별 중앙값을 다시 요약한 {baseline} {unit}과 비교해 {direction}. 안전 우선 선별, 조회 범위의 영향을 받는 관측 자료 비교이며 하루 전체의 분포나 변화량은 아니에요. 같은 지표, 단위, 출처만 비교했으며 개인 정상 범위나 질병 진단 기준은 아니에요. 측정 조건을 확인하고 변화가 이어지거나 불편한 증상이 있으면 기록을 의료진과 함께 검토하세요. 현재의 주의 수치, 응급 안내가 이 비교보다 우선해요.',
  'dailyReport.systemCalendar.unavailable':
    '시스템 캘린더 접근 또는 이번 보고서 범위를 확인하지 못했어요. 일정이 없다는 뜻은 아니에요.',
  'dailyReport.systemCalendar.sourceTitle':
    '시스템 캘린더 계획을 반영한 보고서',
  'dailyReport.systemCalendar.sourceLimit':
    '일정은 계획이며 실제 참석, 운동 완료 또는 진료 사실을 증명하지 않아요.',
  'dailyReport.systemCalendar.medical':
    '오늘 시스템 캘린더에서 진료나 건강 관련 단어가 있는 일정 제목 {count}건을 찾았어요. 업무 등 다른 목적일 수 있어 개인 진료 계획으로 단정하지 않아요. 미확정 일정이 포함될 수 있으며 실제 진료 여부는 확인되지 않았어요. 진료가 예정되어 있다면 오늘의 증상, 측정, 복약 기록을 함께 준비해 보세요.',
  'dailyReport.systemCalendar.activity':
    '오늘 시스템 캘린더에서 운동 관련 단어가 있는 일정 제목 {count}건을 찾았어요. 업무 등 다른 목적일 수 있어 본인의 운동 계획으로 단정하지 않아요. 미확정 일정이 포함될 수 있으며 실제 운동을 완료했다는 뜻은 아니에요.',

  'dailyReport.medication.namedAction': '{names} 관련 기록: {text}',
  'dailyReport.medication.identity': '복약 기록에 연결된 약 이름: {name}.',
  'dailyReport.context.appointmentCoverage':
    '이 항목은 앱에 확정해 저장한 진료 일정의 범위예요. 시스템 캘린더 계획은 별도 출처로 표시하며 일정만으로 참석 여부를 추정하지 않아요.',
  'dailyReport.context.appointmentSource': '저장한 진료 일정',
  'dailyReport.context.appointmentFact': '진료 일정: {status}',
  'dailyReport.context.appointment.scheduled': '예정',
  'dailyReport.context.appointment.rescheduled': '변경된 일정',
  'dailyReport.context.appointment.completed': '완료로 기록됨',
  'dailyReport.context.appointment.cancelled': '취소됨',
  'dailyReport.context.doseMissed':
    '복약에서 우선 확인할 점이 있어요. 오늘 누락 또는 건너뜀으로 남긴 기록이 있어요. 약마다 대처가 다르므로 해당 약의 설명서나 처방 지침을 확인하고 불확실하면 약사나 의료진에게 상담하세요. 임의로 보충 복용하거나 용량을 변경하지 마세요. (NHS SPS 복용 누락 안내)',
  'dailyReport.context.doseMissedFocus':
    '복약 누락 또는 건너뜀으로 남긴 기록이 있어요. 임의로 보충 복용하거나 용량을 변경하지 마세요.',
  'dailyReport.context.doseUnknownFocus':
    '복용 여부가 확인되지 않은 기록도 있어요.',
  'dailyReport.context.doseTaken':
    '오늘 기록된 회차의 복용 또는 투여를 완료했어요.',
  'dailyReport.context.doseUnknown':
    '오늘 복약 알림, 미기록 등 복용 여부가 확정되지 않은 상태가 있어요. 이를 누락이나 복용 완료로 바꾸어 판단하지 않았어요. 중복 복용을 피하도록 기존 복약 기록과 처방 지침을 기준으로 관리하세요.',
  'dailyReport.context.symptomFollowUp':
    '지속 중으로 남아 있는 증상 기록이 있어요. 현재도 이어지거나 악화되면 의료진과 상담하고, 시작 시점, 좋아지거나 심해지는 상황을 정리해 전달하세요. 기록만으로 현재 증상이나 원인을 확정하지 않아요. 응급 증상이 있으면 기록 정리나 예약을 기다리지 말고 즉시 응급 도움을 받으세요.',
  'dailyReport.context.visitSymptoms':
    '오늘 진료 일정 기록과 지속 중으로 남은 증상 기록을 함께 확인했어요. 진료 시 증상 경과와 측정 기록을 함께 보여 주면 상담에 도움이 돼요. 일정만으로 실제 진료를 받았다고 판단하거나 진료 때까지 증상을 기다리라고 권하지 않아요.',
  'dailyReport.context.visitMedication':
    '오늘 진료 일정과 복약 기록이 함께 있어요. 상담 시 실제 복용한 약과 누락되거나 불확실한 회차를 함께 전달하세요. 일정이 있다는 이유만으로 진료 완료나 처방 변경을 추정하지 않았어요.',
  'dailyReport.context.visitOnly':
    '오늘 확정해 저장한 진료 일정이 있어요. 일정의 기록 상태와 실제 방문 여부는 다를 수 있어요. 원래 안내받은 예약 및 준비 사항을 확인하세요.',
  'dailyReport.context.visitCompleted':
    '오늘 완료로 저장한 진료 일정이 있어요. 진료 후 안내받은 관리 계획을 따르되, 이 일정 자체에는 진단이나 새 처방 내용이 확인되지 않아 임의로 추가하지 않았어요.',
  'dailyReport.context.coverage':
    '이 보고서는 현재 접근 가능한 당일 기록을 먼저 종합했어요. 전체 건강을 정상 또는 이상으로 단정하지 않으며, 미측정, 동기화 미확인, 누락된 자료는 정상으로 채우지 않았어요. 캘린더 계획은 실제 방문과 구분하고 출처별 접근, 확인 범위를 표시해요. 개인 비교가 표시된 경우에만 최근 관측값을 함께 살폈으며, 비교할 자료가 없다고 정상으로 판단하지 않아요.',
} as const;
