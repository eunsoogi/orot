import { healthMetricNamesKo } from './healthMetricNamesKo';
import { overviewBloodPressureKo } from './overviewBloodPressureKo';
import { overviewMetricStatesKo } from './overviewMetricStatesKo';

import { generatedMaterialTitles } from './generatedMaterialTitles';

export const overviewKo = {
  ...overviewBloodPressureKo,
  ...overviewMetricStatesKo,
  'healthPatterns.title': generatedMaterialTitles.health_pattern,
  'healthPatterns.metric.asleep': '수면 시간',
  'healthPatterns.metric.deepSleep': '깊은 수면 시간',
  'healthPatterns.metric.remSleep': '렘 수면 시간',
  'healthPatterns.metric.bedtime': '잠든 시각',
  'healthPatterns.metric.wake': '깬 시각',
  'healthPatterns.metric.steps': '걸음 수',
  'healthPatterns.metric.workoutActive': '운동 활동 시간',
  'healthPatterns.metric.workoutElapsed': '전체 운동 시간',
  'healthPatterns.metric.workoutSessions': '운동 횟수',
  'healthPatterns.metric.workoutStart': '첫 운동 시작 시각',
  'healthPatterns.metric.workoutEnd': '마지막 운동 종료 시각',
  'healthPatterns.metric.firstMeal': '첫 식사 기록 시각',
  'healthPatterns.metric.lastMeal': '마지막 식사 기록 시각',
  'healthPatterns.metric.restingHeartRate': '안정 시 심박수',
  'healthPatterns.metric.walkingHeartRate': '걷기 심박수',
  'healthPatterns.metric.workoutHeartRate': '운동 심박수',
  'healthPatterns.metric.bodyMass': '체중',
  'healthPatterns.metric.systolic': '수축기 혈압',
  'healthPatterns.metric.diastolic': '이완기 혈압',
  'healthPatterns.question.recordedSleep':
    '기록이 있는 밤의 평균 수면 시간은 얼마였나요?',
  'healthPatterns.observed.mean': '기록이 있는 밤에는 평균 {value} 잤어요.',
  'healthPatterns.observed.nights': '기록이 있는 밤 평균 {value}',
  'healthPatterns.observed.rule':
    '이 기간에 잠들어 다음 날 깬 기록만 골라 실제로 잔 시간의 평균을 구했어요.',
  'healthPatterns.question.weekpart':
    '평일과 주말의 {outcome}, 차이가 있었나요?',
  'healthPatterns.question.sameDay':
    '같은 날의 {exposure}에 따라 {outcome}에는 어떤 차이가 있었나요?',
  'healthPatterns.question.sameNight':
    '{exposure}에 따라 그날 밤 {outcome}에는 어떤 차이가 있었나요?',
  'healthPatterns.question.followingDay':
    '{exposure}에 따라 다음 날 {outcome}에는 어떤 차이가 있었나요?',
  'healthPatterns.suggestedQuestion.weekpart': '평일과 주말 사이에',
  'healthPatterns.suggestedQuestion.sameDay': '같은 날의 {exposure}에 따라',
  'healthPatterns.suggestedQuestion.sameNight': '{exposure}에 따라 그날 밤',
  'healthPatterns.suggestedQuestion.followingDay': '{exposure}에 따라 다음 날',
  'healthPatterns.suggestedQuestion.comparisonDifference':
    '{comparison} {outcome}에 차이가 있었나요?',
  'healthPatterns.suggestedQuestion.outcomeDifference':
    '{outcome}에 {comparison} 차이가 있었나요?',
  'healthPatterns.suggestedQuestion.comparisonSimilarity':
    '{comparison} {outcome}의 기록은 비슷했나요?',
  'healthPatterns.suggestedQuestion.outcomeSimilarity':
    '{outcome}의 기록은 {comparison} 비슷했나요?',
  'healthPatterns.otherQuestions': '다른 질문 보기',
  'healthPatterns.questions': '패턴을 찾아볼 질문',
  'healthPatterns.savedPeriod': '분석 기간 {weeks}주',
  'healthPatterns.savedPeriodDays': '분석 기간 {days}일',
  'healthPatterns.savedUnavailable': '저장된 비교를 표시할 수 없어요.',
  'healthPatterns.period': '최근 {weeks}주',
  'healthPatterns.preparing': '비교할 수 있는 기록을 확인하고 있어요.',
  'healthPatterns.noQuestions':
    '지금 비교할 수 있는 기록으로는 추천할 질문이 없어요.',
  'healthPatterns.running': '선택한 기록을 비교하고 있어요.',
  'healthPatterns.nonComparable':
    '선택한 기간에는 이 비교를 할 수 없어요. 기간을 바꾸거나 다른 질문을 골라 주세요.',
  'healthPatterns.modelUnavailable':
    '선택한 기기 내 모델을 확인하지 못했어요. 모델 설정을 확인하거나 잠시 후 다시 시도해 주세요.',
  'healthPatterns.failed':
    '비교를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'healthPatterns.denied': '지금은 비교할 기록을 사용할 수 없어요.',
  'healthPatterns.cancelled': '비교가 취소됐어요.',
  'healthPatterns.unit.minutes': '{value}분',
  'healthPatterns.unit.steps': '{value}걸음',
  'healthPatterns.unit.sessions': '{value}회',
  'healthPatterns.unit.bpm': '{value} BPM',
  'healthPatterns.unit.kg': '{value} kg',
  'healthPatterns.unit.pressure': '{value} mmHg',
  'healthPatterns.comparison.chooseQuestion':
    '어떤 비교를 원하시나요? 위에서 기간과 질문을 선택해 주세요.',
  'healthPatterns.comparison.noClearDifference':
    '비교한 기록에서 뚜렷한 차이는 보이지 않았어요.',
  'healthPatterns.comparison.timingHigher':
    '늦은 그룹의 평균이 이른 그룹보다 {diff} 높았어요.',
  'healthPatterns.comparison.timingLower':
    '늦은 그룹의 평균이 이른 그룹보다 {diff} 낮았어요.',
  'healthPatterns.comparison.timingLater':
    '늦은 그룹의 평균 시각이 이른 그룹보다 {diff} 늦었어요.',
  'healthPatterns.comparison.timingEarlier':
    '늦은 그룹의 평균 시각이 이른 그룹보다 {diff} 빨랐어요.',
  'healthPatterns.comparison.amountHigher':
    '높은 그룹의 평균이 낮은 그룹보다 {diff} 높았어요.',
  'healthPatterns.comparison.amountLower':
    '높은 그룹의 평균이 낮은 그룹보다 {diff} 낮았어요.',
  'healthPatterns.comparison.amountLater':
    '높은 그룹의 평균 시각이 낮은 그룹보다 {diff} 늦었어요.',
  'healthPatterns.comparison.amountEarlier':
    '높은 그룹의 평균 시각이 낮은 그룹보다 {diff} 빨랐어요.',
  'healthPatterns.comparison.timingGroups': '이른 그룹 {low}, 늦은 그룹 {high}',
  'healthPatterns.comparison.amountGroups': '낮은 그룹 {low}, 높은 그룹 {high}',
  'healthPatterns.comparison.weekpartGroups':
    '평일 평균 {low}, 주말 평균 {high}',
  'healthPatterns.comparison.weekpartHigher':
    '주말 평균이 평일보다 {diff} 높았어요.',
  'healthPatterns.comparison.weekpartLower':
    '주말 평균이 평일보다 {diff} 낮았어요.',
  'healthPatterns.comparison.weekpartLater':
    '주말에는 평일보다 평균 {diff} 늦었어요.',
  'healthPatterns.comparison.weekpartEarlier':
    '주말에는 평일보다 평균 {diff} 빨랐어요.',
  'healthPatterns.comparison.weekpartRule':
    '기록이 있는 월~금과 토~일을 비교했어요.',
  'healthPatterns.comparison.weekpartSleepRule':
    '잠들기 시작한 날짜를 기준으로 월~금과 토~일을 비교했어요.',
  'healthPatterns.comparison.stepWorkoutRule':
    '관찰 기록을 {split} 기준으로 나눴어요. 걸음 수에는 운동 중 걸음이 포함될 수 있어요.',
  'healthPatterns.comparison.workoutClockStepsRule':
    '{exposure}: {split} 이른 기록과 늦은 기록을 비교했어요. 걸음 수에는 운동 중 걸음이 포함될 수 있어요.',
  'healthPatterns.comparison.atClockMinute': '{time}보다',
  'healthPatterns.comparison.betweenClockMinutes':
    '{earlier}과 {later} 사이를 기준으로',
  'healthPatterns.comparison.timingRule':
    '{exposure}: {split} 이른 기록과 늦은 기록을 비교했어요.',
  'healthPatterns.comparison.mealNightRule':
    '{exposure}: {split} 이른 기록과 늦은 기록을 비교했어요. 자정이 지나도 잠들기 전에 먹은 식사는 전날 식사로 봤어요.',
  'healthPatterns.comparison.rule': '기록을 {split} 기준으로 나눠 비교했어요.',
  'overview.sleepTimeAsleep': '수면 시간',
  'overview.sleepStagesUnavailable': '기록된 수면 단계가 없어요.',
  'overview.sleepStageInterval': '{stage}, {start}부터 {end}까지',
  'visitDayQuestions.open': '진료 당일 질문 보기',
  'visitDayQuestions.title': '진료 당일 물어볼 질문',
  'visitDayQuestions.empty':
    '이 진료에 저장한 질문이 아직 없어요. 대화에서 진료 질문을 준비한 뒤 검토해 저장해 주세요.',
  'visitDayQuestions.readOnly': '검토해 저장한 질문을 읽기만 할 수 있어요.',
  'visitDayQuestions.selectedAppointment': '선택한 진료',
  'visitDayQuestions.currentQuestions': '이 진료에 저장한 질문',
  'visitDayQuestions.originalDate': '이전 진료 일정에 맞춰 준비한 질문',
  'visitDayQuestions.unknownDate': '연결 날짜를 확인할 수 없는 질문',
  'visitDayQuestions.provenance': '저장된 근거 안내',

  'overview.analysis.savedReportDate': '기록 시각: {date}',
  'overview.analysis.open': '분석 화면 열기',
  'overview.analysis.needsRecords': '건강 기록이 필요해요',
  'overview.analysis.back': '한눈에로 돌아가기',
  'overview.analysis.backText': '‹ 한눈에',
  'overview.analysis.empty': '아직 만든 분석이 없어요.',
  'overview.analysis.create': '분석하기',
  'overview.analysis.busy': '분석 중',
  'overview.title': '한눈에',
  'overview.assistantAnalysis': '{name}의 분석',
  'overview.healthOverview': '내 건강 한눈에',
  'overview.metricEdit': '편집',
  'overview.connectHealthData': '건강 데이터 연결',
  'overview.metricSave': '저장',
  'overview.metricCancel': '취소',
  'overview.metricSelectionTitle': '건강 지표 편집',
  'overview.metricChoose':
    '지표를 2개 이상 선택하세요. 심박수는 단독으로 표시할 수 있어요.',
  'overview.metricSelectionLoadError': '선택한 지표를 불러오지 못했어요.',
  'overview.metricSelectionLoading': '선택한 지표를 불러오는 중…',
  'overview.metricReorder': '{metric} 순서 변경',
  'overview.metricReorderHint':
    '손잡이를 드래그하거나 위 또는 아래로 이동하세요.',
  'overview.metricWidgetMoveHint':
    '위 또는 아래로 이동해 순서를 바꿀 수 있어요.',
  'overview.metricMoveUp': '위로 이동',
  'overview.metricMoveDown': '아래로 이동',
  'overview.metricReorderPosition': '{position} / {total}',
  'overview.metricSelectedStatus': '한눈에 표시',
  'overview.metricUnselectedStatus': '표시 안 함',
  'overview.metricError': '건강 기록을 불러오지 못했어요.',
  'overview.metricSaveError': '선택을 저장하지 못했어요.',
  'overview.metricEmpty': '기록이 없어요.',
  'overview.metricWindowEmpty': '최근 14일과 오늘에 기록이 없어요.',
  'overview.metricTruncated': '기록이 많아 이 지표를 모두 확인하지 못했어요.',
  'overview.metricSleep': healthMetricNamesKo.sleep,
  'overview.metricHeartRate': '평균 심박수',
  'overview.heartPanel': '심박수',
  'overview.heartPanelRange': '범위 {minimum}–{maximum}',
  'overview.metricBodyMass': '체중',
  'overview.metricSteps': '걸음수',
  'overview.duration.hoursMinutes': '{hours}시간 {minutes}분',
  'overview.metricUnit.minutes': '분',
  'overview.metricUnit.steps': '걸음',
  'overview.metricChartTitle': '최근 날짜별 기록',
  'overview.metricChartDailySeries': '일별 집계',
  'overview.metricChartSource': '건강 기록',
  'overview.metricChartWindow': '최근 7일',
  'overview.metricChartCoverage': '기록 {recorded}일 / 전체 {total}일',
  'overview.metricStale':
    '기록을 새로 불러오지 못해 이전 데이터를 표시하고 있어요.',
  'overview.dailyMean': '해당 날짜 측정 평균',
  'overview.dailyLatest': '해당 날짜 마지막 측정',
  'overview.dailySum': '해당 날짜 기록 합계',
  'overview.recordedDayMean': '기록된 날의 하루 평균',
  'overview.comparisonPreviousPeriod': '이전 7일',
  'overview.comparisonRecentPeriod': '최근 7일',
  'overview.comparisonCoverage': '기록된 날: {count}일/{total}일',
  'overview.comparisonRowCoverage': '{count}일 기록',
  'overview.partialToday': '오늘 진행 중',
  'overview.recentChanges': '최근 달라진 점',
  'overview.recentChangesOpenHint': '최근 달라진 점을 자세히 봐요.',
  'overview.recentChangesEmpty':
    '비교할 수 있는 기록에서 뚜렷한 변화가 없어요.',
  'overview.recentChangesUnavailable': '지금은 최근 변화를 확인할 수 없어요.',
  'overview.recentChangesLoading': '최근 달라진 점을 확인하고 있어요.',
  'overview.recentChangesUp': '{amount} 늘었어요',
  'overview.recentChangesDown': '{amount} 줄었어요',
  'overview.recentChangesSame': '비슷해요',
  'overview.changeSubjectSleep': '수면 시간이',
  'overview.changeSubjectHeart': '심박수가',
  'overview.changeSubjectRestingHeart': '안정 시 심박수가',
  'overview.changeSubjectWalkingHeart': '걷기 심박수가',
  'overview.changeSubjectWeight': '체중이',
  'overview.changeSubjectWorkout': '운동 시간이',
  'overview.changeSubjectBloodPressure': '혈압',
  'overview.changeWeekly': '최근 7일, 하루 평균',
  'overview.changeObservedWeekly': '최근 7일, 기록된 날 평균',
  'overview.changeTodaySteps': '오늘, 어제 같은 시간까지와 비교해 {movement}.',
  'overview.changeStepsUp': '{amount} 더 걸었어요',
  'overview.changeStepsDown': '{amount} 덜 걸었어요',
  'overview.changeStepsSame': '걸음 수가 비슷해요',
  'overview.noChanges': '비교할 기록이 쌓이면 달라진 점을 알려드려요.',
  'overview.sourceUnknown': '출처 정보 없음',
  'overview.measurementUnknown': '측정 시각 알 수 없음',
  'overview.artifact.visitTitle': generatedMaterialTitles.visit_questions,
  'overview.artifact.dailyTitle': generatedMaterialTitles.daily_report,
  'overview.artifact.possibilityTitle': generatedMaterialTitles.possibilities,
  'overview.artifact.error': '결과를 준비하지 못했어요.',
  'overview.artifact.retryRead': '다시 불러오기',
  'overview.savedQuestionCount': '저장한 질문 {count}개',
  'overview.newRecording': '새 상담 녹음',
  'overview.preparationQuestions': '진료 전 확인할 질문',
  'overview.preparationPending':
    '아직 준비 질문을 저장하지 않았어요. 진료 전에 확인할 내용을 정리해 보세요.',
  'overview.preparationLoading': '저장한 질문을 확인하고 있어요.',
  'overview.preparationError': '저장한 질문을 불러오지 못했어요.',
} as const;
