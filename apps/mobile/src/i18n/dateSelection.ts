/**
 * Copy for the shared monthly date-selection sheet. The native sheet receives
 * these strings with each request, so its buttons, alerts and the app-drawn
 * month grid (previous/next month, month/year wheel, today and expanded
 * states) follow the app language instead of the bundle or system language.
 */
export const dateSelectionKo = {
  'dateSelection.referenceDate': '기준일',
  'dateSelection.cancel': '취소',
  'dateSelection.done': '완료',
  'dateSelection.preserveOriginal':
    '기존 날짜는 유지돼요. 변경하려면 달력에서 새 날짜를 선택해 주세요.',
  'dateSelection.invalidTitle': '선택할 수 없는 날짜예요',
  'dateSelection.invalidMessage': '다른 날짜를 선택해 주세요.',
  'dateSelection.confirm': '확인',
  'dateSelection.previousMonth': '이전 달',
  'dateSelection.nextMonth': '다음 달',
  'dateSelection.chooseMonthYear': '월과 연도 선택',
  'dateSelection.expanded': '펼쳐짐',
  'dateSelection.collapsed': '접힘',
  'dateSelection.today': '오늘',
  'dateSelection.monthColumn': '월',
  'dateSelection.yearColumn': '연도',
} as const;
