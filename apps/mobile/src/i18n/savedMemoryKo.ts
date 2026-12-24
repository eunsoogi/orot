import { generatedMaterialTitles } from './generatedMaterialTitles';

/** Presentation only; memory content and its privacy lifecycle are not localized. */
export const savedMemoryKo = {
  'settings.memoryRecovery.check': '설정 상태 다시 확인',
  'settings.memoryRecovery.confirm':
    '현재 상태를 확인할 수 없어요. 이 설정의 자동 저장만 끌까요? 이미 저장된 기억은 삭제하지 않아요.',
  'settings.memoryRecovery.cancel': '취소',
  'settings.memoryRecovery.turnOff': '자동 저장 끄기',
  'savedMemory.missingGeneratedTarget':
    '이 대화에서 저장할 답변이나 결과를 찾지 못했어요. 원본을 열고 다시 요청해 주세요.',
  'savedMemory.pickGeneratedReport':
    '보관할 원본 일일 보고서의 기억에 보관하기 버튼을 눌러 주세요.',
  'savedMemory.bookmarkDailyReport': `원본 ${generatedMaterialTitles.daily_report}을 기억에 보관하기`,
  'savedMemory.reviewArchivedVisitBookmark':
    '만든 진료 질문 보기 버튼을 눌러 원본을 확인하고 기억에 보관해 주세요.',
  'savedMemory.previewArchivedVisitQuestions': '만든 진료 질문 보기',
  'savedMemory.bookmarkVisitQuestions': `원본 ${generatedMaterialTitles.visit_questions}을 기억에 보관하기`,
  'savedMemory.generatedReportVisitQuestions': `AI가 만든 ${generatedMaterialTitles.visit_questions}`,
  'savedMemory.bookmarkHealthSummary': `원본 ${generatedMaterialTitles.health_summary}을 기억에 보관하기`,
  'savedMemory.bookmarkDiseasePossibilities': `원본 ${generatedMaterialTitles.possibilities}을 기억에 보관하기`,
  'savedMemory.generatedReportDiseasePossibilities': `AI가 만든 ${generatedMaterialTitles.possibilities}`,
  'savedMemory.generatedReportHealthSummary': `AI가 만든 ${generatedMaterialTitles.health_summary}`,
  'savedMemory.generatedReportHealthSummarySection':
    '건강 요약에서 보관한 부분',
  'savedMemory.generatedReportSectionUnverified':
    '건강 요약에서 고른 부분이 기억에 보관됐는지 확인하지 못했어요.',
  'savedMemory.generatedReportHealthSummarySectionSaved':
    '건강 요약에서 고른 부분을 기억에 보관했어요.',
  'savedMemory.generatedReportSaved': '보고서 링크를 기억에 보관했어요.',
  'savedMemory.generatedReportUnavailable': '원본 보고서를 확인할 수 없어요.',
  'savedMemory.generatedReportDaily': `AI가 만든 ${generatedMaterialTitles.daily_report}`,
  'savedMemory.generatedReportOrigin':
    'AI가 작성한 원본 보고서 링크예요. 내가 말한 내용을 저장한 기억이 아니에요. AI는 저장된 보고서를 찾아 읽을 수 있어요.',

  'savedMemory.quarantinedParent':
    '이 기억의 저장된 내용을 표시할 수 없어요. 사용할 수 없는 기억은 AI가 재사용하지 않아요.',
  'savedMemory.historicalSnapshot':
    '지금 확인할 수 없는 출처가 있어 저장된 내용만 표시해요. AI는 이 기억을 재사용하지 않아요.',
  'savedMemory.notReused': 'AI가 재사용하지 않아요',
  'savedMemory.reviewAgain':
    '원래 진료 질문이나 조사 화면에서 최신 근거로 다시 검토해 새 기억을 저장해 주세요. 이 화면에서는 AI 요청을 보내지 않아요.',
  'savedMemory.contentTitle': '기억 내용',
  'savedMemory.metadataTitle': '저장 정보',
  'savedMemory.sourceCount': '연결된 출처 {count}개',
  'savedMemory.userStated': '사용자가 말한 내용',
  'savedMemory.openDetail': '기억 상세 보기',
  'savedMemory.detailTitle': '기억 상세',
  'savedMemory.notFound': '이 기억은 더 이상 볼 수 없어요.',
  'savedMemory.preference': '선호',
  'savedMemory.reviewedInteraction': '검토한 대화',
  'savedMemory.taskContext': '작업 맥락',
  'savedMemory.share': '기억 공유',
  'savedMemory.shareFailed':
    '지금은 이 기억을 공유할 수 없어요. 내용을 확인한 뒤 다시 시도해 주세요.',
  'savedMemory.delete': '기억 삭제',
  'savedMemory.confirmDelete':
    '이 기억을 삭제할까요? 연결된 원본 기록은 삭제하지 않아요.',
  'savedMemory.deleteUnavailable':
    '이 기억은 안전하게 삭제할 수 있는 항목인지 확인하지 못했어요.',
  'savedMemory.deleteFailed': '기억을 삭제하지 못했어요. 다시 시도해 주세요.',
  'savedMemory.title': '기억',
  'savedMemory.summary': '이 기기에 저장된 기억을 확인해요',
  'savedMemory.closeMemory': '기억 닫기',
  'savedMemory.openMemory': '저장된 기억 보기',
  'savedMemory.refresh': '새로고침',
  'savedMemory.privacy':
    "이 화면을 열어도 AI에 전송되지 않아요. AI는 답변할 때 과거 건강 기록, '사용자가 직접 말한 내용'으로 표시된 기억, 대화에서 자동으로 저장한 메모, 검토한 진료 질문, 저장된 보고서, 이전 대화를 찾아 읽을 수 있어요. 외부 AI를 쓰면 읽은 내용이 동의한 범위에서 전송돼요.",
  'savedMemory.loading': '기억을 불러오는 중이에요.',
  'savedMemory.failed': '기억을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
  'savedMemory.invalidated': '기록이 변경되어 기억을 다시 불러와야 해요.',
  'savedMemory.reload': '다시 불러오기',
  'savedMemory.retry': '다시 시도',
  'savedMemory.empty': '아직 저장된 기억이 없어요.',
  'savedMemory.confirmed': '사용자 확인',
  'savedMemory.reviewed': '사람이 검토',
  'savedMemory.more': '더 보기',
  'savedMemory.close': '닫기',
  'savedMemory.count': '저장된 기억 {count}개',
  'savedMemory.savedAt': '저장: {date}',
  'savedMemory.sources': '출처 {count}개',
} as const;
