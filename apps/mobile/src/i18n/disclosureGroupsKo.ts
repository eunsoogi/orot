/** Row titles and short lines of the external transfer consent. A line names only what
 * is sent; the full text of each kind stays in its own catalog and opens under the row. */
export const disclosureGroupsKo = {
  'disclosureGroup.conversation': '대화와 기록',
  'disclosureGroup.conversationLine':
    '질문과 대화, 선택한 건강 기록, 기억, 진료 예약, 녹음 전사문 등',
  // The call lines name no visit data: the tools of a call do not send any.
  'disclosureGroup.callLine':
    '통화 중 질문과 대화, 선택한 건강 기록, 기억, 녹음 전사문 등',
  // The call audio goes to another recipient than the top names, so each sentence
  // names its own and starts on its own line.
  'disclosureGroup.callAudioLine':
    '통화 음성과 대화는 {recipient}({model})에 보내요',
  'disclosureGroup.callRecordsLine':
    '통화 중 질문과 대화, 선택한 건강 기록, 기억, 녹음 전사문 등은 {toolModel}에 보내요',
  'disclosureGroup.meals': '식단 기록',
  'disclosureGroup.mealsLine': '식사 시각, 끼니, 메뉴 이름을 글로만 보내요',
  'disclosureGroup.photos': '사진',
  'disclosureGroup.photosLine':
    '{kinds}. 사진에 보이는 사람, 장소, 글자도 전송돼요.',
  'disclosureGroup.photosFee': '이용료가 늘 수 있어요.',
  'disclosureGroup.sentPhotos': '대화에 보낸 사진',
  'disclosureGroup.reportPhotos': '보고서에 쓰는 사진',
  'disclosureGroup.mealPhotos': '식단 사진',
  'disclosureGroup.dayPhotos': '고른 날짜의 사진',
  'disclosureGroup.files': '파일',
  'disclosureGroup.fileLine': '선택한 PDF, TXT 파일 원본과 질문',
  'disclosureGroup.fileTextLine':
    '선택한 PDF, TXT 파일에서 뽑은 본문과 질문 (원본은 보내지 않아요)',
  'disclosureGroup.search': '검색',
  'disclosureGroup.searchLine': '검색어만 보내요: {kinds}',
  'disclosureGroup.web': '공개 웹',
  'disclosureGroup.medical': 'Europe PMC 의학 문헌',
  'disclosureGroup.calendar': '캘린더',
  'disclosureGroup.calendarLine':
    '일정 제목과 시간만 보내요 (진료 일정 분류용)',
  // When the calendar model is not the recipient and model at the top of the consent.
  'disclosureGroup.calendarTargetLine':
    '일정 제목과 시간만 {recipient}({model})에 보내요 (진료 일정 분류용)',
  'disclosureGroup.continuingLine':
    '계속 적용돼요. 모델 설정에서 철회할 수 있어요.',
  'disclosureGroup.callFeeLine':
    'API 사용료가 따로 발생할 수 있어요. 설정의 개인정보 보호에서 지울 수 있어요.',
} as const;
