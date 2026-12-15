/** Settings > AI tools copy. Names and purposes describe what the assistant
 * can use; they never show internal tool IDs, schemas or provider details. */
export const aiToolCatalogKo = {
  'settings.aiTools': 'AI 도구',
  'settings.aiTools.intro':
    '오롯이 대화 경로에 등록해 둔 도구예요. 이 목록은 보기 전용이에요. 실제 사용은 선택한 AI 모델, 권한과 동의 설정에 따라 달라요.',
  // Only pending tools may be described as coming to Live (#1131 policy).
  'settings.aiTools.liveGap':
    '음성 통화에서는 도구 {count}개를 쓰지 않고 글 대화에서 써요. 각 도구의 상태는 아래 목록에 있어요.',
  'settings.aiTools.livePending':
    '이 중 {count}개는 음성 통화에서도 쓸 수 있도록 준비 중이에요.',
  'settings.aiTools.route.text': '글 대화',
  'settings.aiTools.route.live': '음성 통화',
  // Pills: a route name alone means the tool is supported there.
  'settings.aiTools.pill.searchConsent': '검색 동의 필요',
  'settings.aiTools.pill.pending': '{route} 준비 중',
  // Spoken route states; an unsupported route has no pill but is still read.
  'settings.aiTools.spoken.available': '{route}에서 지원.',
  'settings.aiTools.spoken.with-search-consent':
    '{route}에서 검색 동의 후 지원.',
  'settings.aiTools.spoken.text-only': '{route}에서는 쓰지 않아요.',
  'settings.aiTools.spoken.pending': '{route}에서는 준비 중이에요.',
  'settings.aiTools.rowLabel': '{name}. {description} {routes}',
  'settings.aiTools.group.health': '건강 기록',
  'settings.aiTools.group.records': '개인 기록',
  'settings.aiTools.group.memory': '기억',
  'settings.aiTools.group.saved': '저장된 결과',
  'settings.aiTools.group.search': '외부 검색',
  'settings.aiTools.group.save': '저장',
  'settings.aiTools.tool.health.name': '건강 기록 확인',
  'settings.aiTools.tool.health.description':
    '건강 앱에서 가져온 측정값과 기록을 기간별로 확인해요.',
  'settings.aiTools.tool.heartRate.name': '심박수 확인',
  'settings.aiTools.tool.heartRate.description':
    '물어본 기간의 심박수 기록을 확인해요.',
  'settings.aiTools.tool.records.name': '개인 기록 검색',
  'settings.aiTools.tool.records.description':
    '직접 남긴 기록과 진료 기록에서 관련 내용을 찾아요.',
  'settings.aiTools.tool.documents.name': '의료 문서 검색',
  'settings.aiTools.tool.documents.description':
    '가져온 의료 문서에서 관련 내용을 찾아요.',
  'settings.aiTools.tool.recordingTranscript.name': '녹음 전사 확인',
  'settings.aiTools.tool.recordingTranscript.description':
    '고른 녹음의 전사 내용을 읽어요.',
  'settings.aiTools.tool.recordSource.name': '기록 원문 확인',
  'settings.aiTools.tool.recordSource.description':
    '답변에 쓴 기록의 원문을 다시 확인해요.',
  'settings.aiTools.tool.memory.name': '기억 검색',
  'settings.aiTools.tool.memory.description':
    '저장한 기억에서 관련 내용을 찾아요.',
  'settings.aiTools.tool.memorySource.name': '기억 원문 확인',
  'settings.aiTools.tool.memorySource.description':
    '답변에 쓴 기억의 원문을 다시 확인해요.',
  'settings.aiTools.tool.summaries.name': '저장된 요약 검색',
  'settings.aiTools.tool.summaries.description':
    '저장된 건강 요약과 보고에서 내용을 찾아요.',
  'settings.aiTools.tool.conversations.name': '이전 대화 검색',
  'settings.aiTools.tool.conversations.description':
    '저장된 이전 대화에서 관련 내용을 찾아요.',
  'settings.aiTools.tool.research.name': '저장된 조사 검색',
  'settings.aiTools.tool.research.description':
    '저장된 조사 결과에서 내용을 찾아요.',
  'settings.aiTools.tool.web.name': '웹검색',
  'settings.aiTools.tool.web.description':
    '공개 웹에서 건강 정보를 찾아요. 검색어가 검색 서비스로 보내져요.',
  'settings.aiTools.tool.literature.name': '의학 문헌 검색',
  'settings.aiTools.tool.literature.description':
    '공개 의학 문헌을 찾아요. 검색어가 문헌 검색 서비스로 보내져요.',
  'settings.aiTools.tool.ordinaryMemory.name': '대화 중 기억 제안',
  'settings.aiTools.tool.ordinaryMemory.description':
    '지금 말한 습관이나 선호를 기억으로 남길지 제안해요.',
  'settings.aiTools.tool.statedMemory.name': '말한 내용 원문 저장',
  'settings.aiTools.tool.statedMemory.description':
    '기억해 달라고 한 말을 원문 그대로 기억에 저장해요.',
  'settings.aiTools.tool.priorStatement.name': '앞서 말한 내용 기억',
  'settings.aiTools.tool.priorStatement.description':
    '대화 앞부분에서 말한 내용을 기억으로 저장해요.',
  'settings.aiTools.tool.currentStatement.name': '지금 말한 내용 기억',
  'settings.aiTools.tool.currentStatement.description':
    '지금 말한 내용을 기억으로 저장해요.',
  'settings.aiTools.tool.answer.name': '답변 기억',
  'settings.aiTools.tool.answer.description':
    '바로 앞 답변을 기억으로 저장해요.',
  'settings.aiTools.tool.dailyReport.name': '일일 보고 기억',
  'settings.aiTools.tool.dailyReport.description':
    '방금 본 일일 보고를 기억으로 저장해요.',
  'settings.aiTools.tool.possibilities.name': '질병 가능성 보고 기억',
  'settings.aiTools.tool.possibilities.description':
    '방금 본 질병 가능성 보고를 기억으로 저장해요.',
  'settings.aiTools.tool.healthSummary.name': '건강 요약 기억',
  'settings.aiTools.tool.healthSummary.description':
    '방금 본 건강 요약을 기억으로 저장해요.',
} as const;
