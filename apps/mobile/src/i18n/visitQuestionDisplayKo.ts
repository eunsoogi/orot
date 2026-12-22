/** Display-only restoration warnings and card actions; source lineage and clinical intent are unchanged. */
export const visitQuestionDisplayKo = {
  'visitRestore.generatedOnly':
    '이전 AI 결과를 복원했어요. 직접 인용 위치가 저장되지 않은 질문은 다시 생성해 주세요.',
  'visitRestore.clarificationsOnly':
    '의료진에게 확인할 질문으로 저장했어요. 생성 당시의 추가 경고는 복원되지 않았습니다.',
  'visitRestore.missingSpan':
    '원문 근거 위치가 저장되지 않은 질문은 인용을 표시하지 않습니다. 원본 기록을 직접 확인해 주세요.',
  'visitRestore.periodRestored':
    '기간별 건강 근거는 저장된 범위로 연결했어요. 생성 당시의 추가 경고는 보관되지 않았으니 근거를 열어 다시 확인해 주세요.',
  'visitRestore.missingVersions':
    '이전에 저장한 질문에는 생성 당시의 추가 경고와 원본 버전 정보가 포함되지 않습니다. 표시된 원문 근거를 함께 확인해 주세요.',
  'visitRestore.generationClarificationRestored':
    '의료진에게 확인할 질문과 생성 당시의 추가 안내를 불러왔어요.',
  'visitRestore.generationRestored':
    '저장된 생성 경고와 원문 근거 연결을 불러왔어요.',
  'visitRestore.savedScope': '이전에 저장한 질문 안내: {notice}',
  'visitRestore.webNotSaved':
    '{notice} 공개 웹검색 결과와 출처는 저장되지 않았어요.',
  'visitCard.up': '위로',
  'visitCard.down': '아래로',
  'visitCard.remove': '삭제',
  'visitCard.clarification': '의료진에게 확인할 질문',
  'visitCard.legacy': '원문 위치를 복원하지 못한 저장 질문',
  'visitCard.grounded': '기록에 근거한 질문',
  'visitCard.singleSource': '근거 1개 보기',
  'visitCard.openDocumentSource': '근거 열기',
  'visitCard.sourceOrdinal': '근거 {number}',
  'visitCard.edit': '수정',
  'visitCard.doneEditing': '완료',
  'visitCard.editDetails': '질문 {number} 세부 수정',
  'visitCard.generatedSource': '생성에 사용한 이전 AI 결과 보기',
} as const;
