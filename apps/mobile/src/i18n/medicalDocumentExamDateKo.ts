/** Exam-date copy distinguishes a user-confirmed date from the import time. */
export const medicalDocumentExamDateKo = {
  'medicalDocument.examDate.newReportDocument':
    '새 문서를 반영하려면 다시 만들어 주세요',
  'medicalDocument.examDate.label': '검사일',
  'medicalDocument.examDate.unknown': '확인되지 않음',
  'medicalDocument.examDate.hint':
    '문서에 적힌 검사일을 직접 확인해 입력해 주세요. 가져온 날짜는 검사일로 쓰지 않아요.',
  'medicalDocument.examDate.choose': '검사일 선택',
  'medicalDocument.examDate.clear': '검사일 지우기',
  'medicalDocument.examDate.saving': '검사일을 저장하고 있어요.',
  'medicalDocument.examDate.saved': '검사일을 저장했어요.',
  'medicalDocument.examDate.cleared': '검사일을 지웠어요.',
  'medicalDocument.examDate.savedUnconfirmed':
    '검사일을 저장했어요. 저장된 내용을 다시 불러오지 못해, 문서를 다시 열면 확인할 수 있어요.',
  'medicalDocument.examDate.saveFailed':
    '검사일을 저장하지 못했어요. 다시 시도해 주세요.',
  'medicalDocument.examDate.pickerFailed': '날짜 선택을 열지 못했어요.',
  'medicalDocument.citation.examDate': '검사일 {date}',
  'medicalDocument.citation.examDateUnknown': '검사일 미확인',
  'medicalDocument.citation.page': '{page}쪽',
  'medicalDocument.citation.pageRangeSpoken': '{first}쪽부터 {last}쪽까지',
  'dailyReport.document': '가져온 문서: {title} ({examDate})',
  'dailyReport.document.untitled': '제목 없는 문서',
  'dailyReport.documentExcerpt': '{title} ({examDate}{page}) 발췌: {text}',
  'medicalDocument.notice.document': '{title}({date})',
  'medicalDocument.notice.more': '외 {count}건',
  'medicalDocument.notice.notRead':
    '이 보고서에는 가져온 문서가 반영되지 않았어요: {documents}. 반영하려면 보고서를 다시 만들어 주세요.',
  'medicalDocument.notice.partiallyRead':
    '{title}({date}): 검색 가능한 {indexed}쪽 중 {admitted}쪽을 참고 자료로 제공했어요. 필요한 쪽은 원본 문서에서 확인해 주세요.',
  'medicalDocument.notice.notSaved':
    '가져온 문서 정보 없이 저장된 보고서예요. 새 문서를 반영하려면 보고서를 다시 만들어 주세요.',
  'medicalDocument.notice.outsidePeriod':
    '검사일이 보고서 기간 밖이라 반영하지 않은 문서: {documents}. 포함하려면 기간을 넓혀 보고서를 다시 만들어 주세요.',
} as const;
