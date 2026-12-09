import { dailyReportDocumentCoverageKo } from './dailyReportDocumentCoverageKo';

export const dailyReportCoverageKo = {
  ...dailyReportDocumentCoverageKo,
  'dailyReport.coverage.attention': '확인이 필요한 자료',
  'dailyReport.systemCalendar.notIncluded':
    '시스템 캘린더 자료는 이 보고서에 반영되지 않았어요.',
  'dailyReport.systemCalendar.readUnavailable':
    '시스템 캘린더 기록을 확인하지 못했어요.',
  'dailyReport.systemCalendar.scopedOut':
    '시스템 캘린더는 이번 보고서 범위에 포함하지 않았어요.',
  'dailyReport.statisticCitation': '통계 출처 {number} · 근거 원본 {count}건',
  'dailyReport.otherBackingSources': '그 외 근거 원본 {count}건',
  'dailyReport.coverage.recordedScope': '기록된 기간 기준',
  'dailyReport.coverage.count': '불러온 원본 기록 {count}건',
  'dailyReport.coverage.countUnknown': '입력 기록 수 미확인',
  'dailyReport.coverage.none': '입력 자료 범위 미확인',
  'dailyReport.coverage.stateUnknown': '저장된 기록 기준',
  'dailyReport.coverage.syncComplete': '동기화 완료',
  'dailyReport.coverage.syncRetryable': '동기화 재시도 필요',
  'dailyReport.coverage.syncNotRequested': '동기화 확인 안 함',
  'dailyReport.coverage.freshnessUnknown': '자료 최신 시각 미확인',
  'dailyReport.coverage.lastSuccessful': '마지막 성공 확인: {time}',
  'dailyReport.coverage.lastAttempt': '마지막 확인 시도: {time}',
  'dailyReport.coverage.details.show': '제한과 확인 시각 보기',
  'dailyReport.coverage.details.hide': '제한과 확인 시각 접기',
} as const;
