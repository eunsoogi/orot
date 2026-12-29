/** App-owned names for sources a reply could not read. Never model text.
 * At a Glance views reuse their screen titles (see unreadSourceNotice). */
export const unreadSourceKo = {
  'ragConversation.unreadSource.notice':
    '다음 출처는 읽지 못해 답변에 반영하지 못했어요.\n{sources}',
  'ragConversation.unreadSource.overviewMetric': '건강 지표',
  'ragConversation.unreadSource.personalRecord': '개인 기록',
  'ragConversation.unreadSource.reviewedMemory': '기억',
  'ragConversation.unreadSource.generatedArtifact': '저장된 AI 결과',
  'ragConversation.unreadSource.memoryPartlyExcluded':
    '일부 로컬 기억을 안전하게 확인할 수 없어 검색에서 제외했어요.',
  'ragConversation.unreadSource.externalMedical': '의학 문헌',
} as const;
