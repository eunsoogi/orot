// App-authored visit-question UI copy; prompts and persisted memory keep separate contracts.
export const visitQuestionsKo = {
  'visitQuestions.review.title': '다음 진료에서 물어볼 내용',
  'visitQuestions.review.memory.available':
    '이전에 검토한 진료 메모를 함께 확인했어요.',
  'visitQuestions.review.memory.none': '관련된 이전 검토 메모를 찾지 못했어요.',
  'visitQuestions.review.memory.unavailable':
    '이전 검토 메모를 불러오지 못했어요. 다른 기록과 전사 자료를 확인해 주세요.',
  'visitQuestions.review.empty': '저장할 질문을 하나 이상 남겨 주세요.',
  'visitQuestions.review.actions.cancel': '취소',
  'visitQuestions.review.actions.saving': '저장 중…',
  'visitQuestions.review.actions.confirm': '검토 완료하고 저장',
  'visitQuestions.review.question.number': '질문 {number}',
  'visitQuestions.review.question.moveUp': '질문 {number} 위로 이동',
  'visitQuestions.review.question.moveDown': '질문 {number} 아래로 이동',
  'visitQuestions.review.question.remove': '질문 {number} 삭제',
  'visitQuestions.review.question.label': '질문 {number}',
  'visitQuestions.review.question.rationale': '질문 {number} 이유',
  'visitQuestions.review.question.priorityLabel': '질문 {number} 우선순위',
  'visitQuestions.review.question.moveUpAction': '위로',
  'visitQuestions.review.question.moveDownAction': '아래로',
  'visitQuestions.review.question.removeAction': '삭제',
  'visitQuestions.review.question.priority.important': '중요 질문',
  'visitQuestions.review.question.priority.routine': '일반 질문',
  'visitQuestions.review.question.priorityStatus': '{status} 우선순위 변경',
  'visitQuestions.review.evidence.heading': '근거',
  'visitQuestions.review.evidence.source.reviewedMemory': '이전 검토 메모',
  'visitQuestions.review.evidence.source.personalRecord': '건강 기록',
  'visitQuestions.conversation.clarifyGoal':
    '진료에서 가장 확인하고 싶은 증상이나 궁금한 점을 알려 주세요.',
  'visitQuestions.workflow.providerUnavailable':
    '선택한 AI 제공자를 사용할 수 없어요.',
  'visitQuestions.workflow.consent.accountRequired':
    '선택한 계정을 확인한 뒤 설정에서 외부 AI 전송을 허용해 주세요.',
  'visitQuestions.workflow.insufficientEvidenceBudget':
    '추가로 확인할 자료를 위한 여유가 부족해요. 자료를 다시 준비해 주세요.',
  'visitQuestions.workflowResults.failure.needsClarification':
    '질문을 뒷받침할 기록이 충분하지 않거나 기록 사이에 차이가 있어요. 의료진에게 확인할 내용을 알려 주세요.',
  'visitQuestions.workflowResults.failure.staleEvidence':
    '진료 일정이나 기록이 바뀌었어요. 최신 자료로 질문을 다시 준비해 주세요.',
  'visitQuestions.workflowResults.failure.invalidOutput':
    '근거와 내용을 안전하게 확인할 수 없어 질문을 준비하지 못했어요. 다시 시도해 주세요.',
  'visitQuestions.workflowResults.failure.budgetExceeded':
    '허용된 범위 안에서 질문에 필요한 자료를 충분히 확인하지 못했어요.',
  'visitQuestions.workflowResults.failure.unavailable':
    '선택한 AI 제공자에서 질문을 준비하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.',
  'visitQuestions.workflowResults.consentRequired':
    '예약 맥락과 근거를 보내려면 설정에서 선택한 외부 AI 제공자의 전송을 허용해 주세요.',
  'visitQuestions.presentation.noEvidence':
    '질문 근거를 다시 확인할 수 없어 제안을 새로 준비해야 해요.',
  'visitQuestions.presentation.staleEvidence':
    '진료 일정이나 기록이 바뀌었어요. 최신 자료로 질문을 다시 준비해 주세요.',
  'visitQuestions.validation.conflictingRecords':
    '저장된 기록 사이에 차이가 있어 질문을 만들기 전에 어떤 내용이 맞는지 확인이 필요해요.',
  'visitQuestions.validation.noEvidence':
    '질문을 뒷받침할 수 있는 기록을 찾지 못했어요. 어떤 내용을 진료에서 확인하고 싶은지 알려 주세요.',
  'visitQuestions.validation.unverifiedDateOrValue':
    '질문에 기록에서 확인되지 않는 날짜나 수치가 들어 있어 근거를 다시 확인해야 해요.',
  'visitQuestions.validation.unusableClarification':
    '질문을 준비하기 전에 관련 건강 기록과 진료에서 확인할 내용을 살펴봐 주세요.',
  'visitQuestions.inline.generationDetails': '질문 생성 정보',
  'visitQuestions.inline.title': '진료에서 물어볼 질문',
  'visitQuestions.inline.question.label': '질문 {number}',
  'visitQuestions.inline.question.select': '질문 {number} 저장 선택',
  'visitQuestions.inline.question.origin.saved': '저장된 질문',
  'visitQuestions.inline.question.origin.new': '새 질문',
  'visitQuestions.inline.emptySelection': '저장할 질문을 선택해 주세요.',
  'visitQuestions.inline.actions.saving': '저장 중',
  'visitQuestions.inline.actions.save': '선택한 질문 저장',
  'visitQuestions.inline.actions.saveCount': '선택한 질문 저장 ({count})',
  'visitQuestions.saved.count': '{count}개',
  'visitQuestions.conversation.restorationNotice':
    '저장된 질문과 처음 생성된 후보를 불러왔어요. 저장하지 않은 편집은 반영되지 않았을 수 있어요.',
  'visitQuestions.conversation.save.conflict':
    '질문 저장 중 다른 변경이 있었어요. 저장된 목록을 다시 불러와 주세요.',
  'visitQuestions.conversation.save.searchPending':
    '질문은 저장됐지만 검색 반영은 다시 시도해야 해요.',
  'visitQuestions.conversation.save.failed':
    '질문을 저장하지 못했어요. 예약과 근거를 확인하고 다시 시도해 주세요.',
  'visitQuestions.save.refusedCount':
    '질문 {count}개를 저장하지 못했어요. 각 질문의 안내를 확인해 주세요.',
  'visitQuestions.save.appointmentChanged':
    '진료 일정이 바뀌었어요. 일정을 확인하고 질문을 다시 준비해 주세요.',
  'visitQuestions.save.storageFailed':
    '질문을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  'visitQuestions.save.fixFirst': '표시된 질문을 고치면 저장할 수 있어요.',
  'visitQuestions.refused.sourceDeleted':
    '근거로 쓴 기록이 삭제됐어요. 질문을 다시 준비해 주세요.',
  'visitQuestions.refused.evidenceChanged':
    '근거로 쓴 기록이 바뀌었어요. 질문을 다시 준비해 주세요.',
  'visitQuestions.refused.unsupportedValue':
    '근거 기록에 없는 날짜나 수치가 들어 있어요. 기록에 있는 값으로 고쳐 주세요.',
  'visitQuestions.rule.questionTooLong':
    '질문이 300자를 넘었어요. 줄여 주세요.',
  'visitQuestions.rule.questionTooShort':
    '질문이 비어 있거나 너무 짧아요. 내용을 써 주세요.',
  'visitQuestions.rule.questionWithoutMark':
    '질문 끝에 물음표(?)를 넣어 주세요.',
  'visitQuestions.rule.questionNotKorean': '질문은 한국어로 써 주세요.',
  'visitQuestions.rule.questionRepeated':
    '다른 질문과 내용이 같아요. 한쪽을 고쳐 주세요.',
  'visitQuestions.rule.rationaleTooLong':
    '이유가 400자를 넘었어요. 줄여 주세요.',
  'visitQuestions.rule.rationaleTooShort':
    '이유가 비어 있거나 너무 짧아요. 내용을 써 주세요.',
  'visitQuestions.rule.rationaleNotKorean': '이유는 한국어로 써 주세요.',
  'visitQuestions.conversation.actions.regenerate': '질문 다시 만들기',
  'visitQuestions.conversation.actions.prepare': '진료 질문 준비하기',
  'visitQuestions.conversation.regenerate.pendingMessage':
    '작성 중인 메시지를 보내거나 지운 뒤 질문을 다시 만들어 주세요.',
  'visitQuestions.conversation.readOnly.regenerate':
    '이 질문은 지금 저장할 수 없어요. 질문을 다시 만들면 선택해서 저장할 수 있어요.',
  'visitQuestions.conversation.readOnly.closed':
    '이 질문은 지금 저장할 수 없어요.',
  'visitQuestions.conversation.answer.ready':
    '진료에서 물어볼 질문을 준비했어요. 선택하고 수정한 뒤 저장할 수 있어요.',
  'visitQuestions.retained.loadError': '진료 기록을 다시 불러오지 못했어요.',
  'visitQuestions.retained.retry': '진료 기록 다시 불러오기',
  'visitQuestions.recap.loadError': '진료 요약을 불러오지 못했어요.',
  'visitQuestions.recap.status.pending':
    '진료 요약 처리를 기다리거나 진행 중이에요.',
  'visitQuestions.recap.status.consentRequired':
    '진료 요약을 위해 설정에서 외부 AI 전송을 허용해 주세요.',
  'visitQuestions.recap.status.noQuestions':
    '준비된 질문이 없어 요약하지 않았어요.',
  'visitQuestions.recap.status.failed': '진료 요약을 완료하지 못했어요.',
  'visitQuestions.recap.actions.retry': '진료 요약 다시 시도',
  'visitQuestions.recap.heading': '자동 저장된 진료 요약',
  'visitQuestions.recap.answer.userEdited': '내가 수정한 답변: {answer}',
  'visitQuestions.recap.answer.empty': '답변 없음',
  'visitQuestions.recap.questionStatus.evidenceFound':
    '녹음에서 질문을 찾았어요',
  'visitQuestions.recap.questionStatus.notFound': '이 전사에서 찾지 못했어요',
  'visitQuestions.recap.questionStatus.uncertain': '확인하기 어려워요',
  'visitQuestions.recap.answer.quotation': '원문: {quotation}',
  'visitQuestions.recap.answer.summary': 'AI 요약: {summary}',
  'visitQuestions.recap.answer.speakerUncertainty':
    '화자 미확인: {uncertainty}',
  'visitQuestions.recap.actions.playOriginalRecording': '원본 녹음 듣기',
  'visitQuestions.manual.loadError': '진료 질문을 불러오지 못했어요.',
  'visitQuestions.manual.saveUnconfirmed':
    '저장 결과를 확인하지 못했어요. 다시 불러와 확인해 주세요.',
  'visitQuestions.manual.title': '준비한 진료 질문',
  'visitQuestions.manual.instructions':
    '실제로 물어본 질문만 확인해 주세요. 답변은 비워 둘 수 있어요.',
  'visitQuestions.manual.questionAtConfirmation': '확인 당시 질문: {question}',
  'visitQuestions.removeSaved.title': '제외한 질문을 영구 삭제할까요?',
  'visitQuestions.removeSaved.body':
    '제외한 질문과 이 질문을 만든 답변에 저장된 사본, 녹음에서 찾은 이 질문의 답변을 삭제해요. 답변에 다른 질문이 없으면 답변 전체를 삭제해요. 직접 작성하거나 수정한 공식 답변과 이력은 남아요.',
  'visitQuestions.removeSaved.records':
    '이 자료와 이 자료를 만든 답변, 녹음에서 찾은 질문의 답변을 영구 삭제해요. 만든 답변에 저장하지 않은 질문이 있으면 그 질문은 남아요. 직접 작성하거나 수정한 공식 답변과 이력은 남아요.',
  'visitQuestions.removeSaved.reworded':
    '질문을 바꿔 쓴 문장은 다른 답변에 남을 수 있어요.',
  'visitQuestions.removeSaved.answers':
    '이 질문의 문장이 그대로 들어 있는 답변이 {count}개 있어요. 함께 삭제할 답변을 선택할 수 있어요.',
  'visitQuestions.removeSaved.mine': '내가 보낸 메시지는 삭제되지 않아요.',
  'visitQuestions.removeSaved.both':
    '보고서 {reportCount}개와 기억 {memoryCount}개에도 같은 문장이 있어요. 기록과 기억에서 삭제할 수 있어요.',
  'visitQuestions.removeSaved.reports':
    '보고서 {count}개에도 같은 문장이 있어요. 기록에서 삭제할 수 있어요.',
  'visitQuestions.removeSaved.memories':
    '기억 {count}개에도 같은 문장이 있어요. 기억에서 삭제할 수 있어요.',
  'visitQuestions.removeSaved.calls':
    '음성 통화 자막 {count}개에도 같은 문장이 있어요. 대화에서 그 통화를 삭제하면 자막도 삭제돼요.',
  'visitQuestions.removeSaved.together': '질문과 답변 {count}개 삭제',
  'visitQuestions.removeSaved.skipped':
    '질문은 삭제했어요. 안내한 뒤 바뀌거나 새로 생긴 답변 {count}개는 삭제하지 않았어요.',
  'visitQuestions.removeSaved.confirm': '삭제하고 저장',
  'visitQuestions.manual.source.deleted': '출처 삭제됨',
  'visitQuestions.manual.source.deletedLoadError':
    '출처가 삭제된 답변을 불러오지 못했어요.',
  'visitQuestions.manual.source.stale': '원본이 변경된 기록',
  'visitQuestions.manual.source.recordingAnalysis': '녹음 분석 결과',
  'visitQuestions.manual.answer.userEdited': '사용자가 수정한 답변',
  'visitQuestions.manual.evidence.notFound':
    '이 전사에서 질문 근거를 찾지 못했어요.',
  'visitQuestions.manual.evidence.indeterminate': '질문 여부가 불확실해요.',
  'visitQuestions.manual.evidence.found': '이 전사에서 질문 근거를 찾았어요.',
  'visitQuestions.manual.answer.speakerUncertainty':
    '화자는 확인되지 않았어요. {uncertainty}',
  'visitQuestions.manual.answer.empty': '입력한 답변 없음',
  'visitQuestions.manual.actions.edit': '답변 수정',
  'visitQuestions.manual.actions.confirmAsked': '실제로 물어봤어요',
  'visitQuestions.manual.actions.confirmAskedHint':
    '질문을 물어본 뒤 답변을 저장해 확인을 남겨요. 답변은 비워 둘 수 있어요.',
  'visitQuestions.manual.actions.saving': '저장 중',
  'visitQuestions.manual.actions.retrySave': '다시 저장',
  'visitQuestions.manual.status.pending':
    '아직 저장되지 않았어요. 답변을 저장해야 질문 완료로 기록돼요.',
  'visitQuestions.manual.status.saving': '질문 확인을 저장하고 있어요.',
  'visitQuestions.manual.status.saveUnconfirmed':
    '저장 결과를 확인하지 못했어요. 작성한 답변은 남아 있어요.',
  'visitQuestions.manual.status.confirmed': '질문을 물어봤어요',
  'visitQuestions.manual.answer.label': '의료진 답변',
  'visitQuestions.manual.actions.save': '저장',
  'visitQuestions.manual.actions.cancel': '취소',
  'visitQuestions.manual.actions.reload': '다시 불러오기',
} as const;
