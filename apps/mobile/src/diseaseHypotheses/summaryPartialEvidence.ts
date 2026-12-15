/** Remove an obsolete app-owned annotation without changing the stored summary. */
export function summaryProseForDisplay(text: string): string {
  return text.replace(
    /(집계 기간 [0-9]{4}-[0-9]{2}-[0-9]{2} ~ [0-9]{4}-[0-9]{2}-[0-9]{2} \([^)\r\n]+\))(?: · |, )일부 날짜는 하루 중 일부만 포함(?=\.)/gu,
    '$1',
  );
}
