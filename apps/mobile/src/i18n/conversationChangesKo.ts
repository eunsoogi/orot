/** The status lines of an answer. The app writes them after storage, so the
 * words say what really happened and never quote the AI. */
export const conversationChangesKo = {
  'conversationChange.memory.save.done': '기억에 저장했어요',
  'conversationChange.memory.change.done': '기억을 수정했어요',
  'conversationChange.memory.forget.done': '기억을 삭제했어요',
  'conversationChange.record.save.done': '기록에 저장했어요',
  'conversationChange.record.change.done': '기록을 수정했어요',
  'conversationChange.record.forget.done': '기록을 삭제했어요',
  'conversationChange.memory.save.failed': '기억에 저장하지 못했어요',
  'conversationChange.memory.change.failed': '기억을 수정하지 못했어요',
  'conversationChange.memory.forget.failed': '기억을 삭제하지 못했어요',
  'conversationChange.record.save.failed': '기록에 저장하지 못했어요',
  'conversationChange.record.change.failed': '기록을 수정하지 못했어요',
  'conversationChange.record.forget.failed': '기록을 삭제하지 못했어요',
  'conversationChange.undone': '실행 취소했어요',
  'conversationChange.undoFailed': '실행 취소하지 못했어요',
  'conversationChange.open': '보기',
  'conversationChange.undo': '실행 취소',
  'conversationChange.openSource': '이 기억을 말한 메시지 보기',
} as const;
