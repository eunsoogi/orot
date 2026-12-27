/** Text the removed summary formatter wrote for medications. It must keep matching
 * summaries saved earlier, so do not reword it. */
export const computedTopicKo = {
  'computedTopic.title.medications': '복용약',
  'computedTopic.confirmedMedication': '직접 확인한 현재 복용약',
  'computedTopic.prescription': '처방 기록',
  'computedTopic.registeredMedication': '건강 앱에 등록된 약',
  'computedTopic.catalogNamesInEvidence':
    '{label} {count}개 이름은 근거에서 확인할 수 있어요.',
  'computedTopic.noDoseRecords': '개별 복약 기록 미제공',
  'computedTopic.taken': '복용 완료 {count}건',
  'computedTopic.skipped': '건너뜀 {count}건',
  'computedTopic.otherDoses': '기타 복약 기록 {count}건',
  'computedTopic.doseDays': '복약 기록 {days}일',
  'computedTopic.instruction': ' 기록된 복용 지시: {instruction}',
  'computedTopic.sourcePeriod': '집계 기간 {first} ~ {last} ({zone}){partial}.',
  'computedTopic.partialDaySuffix': ', 일부 날짜는 하루 중 일부만 포함',
} as const;
