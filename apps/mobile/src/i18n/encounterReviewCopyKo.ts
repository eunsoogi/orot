/** Display copy only; original clinical and consent meaning is preserved. */
export const encounterReviewCopyKo = {
  'encounterReview.title': '전사에서 찾은 약물 언급과 계획',
  'encounterReview.boundary':
    '전사를 검토해 저장하는 기록이에요. 현재 복용 중인 약이나 의사가 발행한 처방으로 확인하지 않으며, 화자는 알 수 없어요.',
  'encounterReview.start': '이 녹음에서 후보 찾기',
  'encounterReview.restart': '새 검토 시작',
  'encounterReview.restore': '저장된 검토 다시 확인',
  'encounterReview.save': '선택한 후보 검토 후 저장',
  'encounterReview.deny': '모두 거절',
  'encounterReview.cancel': '작업 취소',
  'encounterReview.exclude': '후보 제외',
  'encounterReview.include': '후보 포함',
  'encounterReview.text': '후보 내용',
  'encounterReview.dosage': '약물 언급 설명',
  'encounterReview.idle': '후보 찾기를 누르면 선택한 녹음의 전사만 처리해요.',
  'encounterReview.loading': '저장된 검토를 확인하고 있어요.',
  'encounterReview.completedBatches': '전사 묶음 {count}개를 처리했어요.',
  'encounterReview.running': '선택한 전사를 처리하고 있어요.',
  'encounterReview.saving': '검토한 내용을 저장하고 있어요.',
  'encounterReview.pending':
    '근거와 충돌을 확인하고 저장할 후보를 선택해 주세요.',
  'encounterReview.approvalExpired':
    '앱을 전환하는 동안 저장 승인이 만료됐어요. 기존 후보는 읽을 수 있어요. 편집하거나 저장하려면 새 검토를 시작해 주세요.',
  'encounterReview.candidatePage':
    '후보 {first}–{last} / {total} {selected}개 선택',
  'encounterReview.previousCandidates': '이전 후보',
  'encounterReview.nextCandidates': '다음 후보',
  'encounterReview.empty': '찾은 후보가 없어요. 건강 기록은 저장되지 않았어요.',
  'encounterReview.saved': '검토한 기록을 저장했어요.',
  'encounterReview.denied': '후보를 거절했어요. 건강 기록은 저장되지 않았어요.',
  'encounterReview.cancelled':
    '작업을 취소했어요. 저장 여부는 저장된 검토를 다시 확인해 주세요.',
  'encounterReview.unavailable':
    '이 검토를 사용할 수 없어요. 전사와 녹음 상태를 확인한 뒤 새 검토를 시작해 주세요.',
  'encounterReview.selection-required':
    '설정에서 사용할 AI를 먼저 선택해 주세요.',
  'encounterReview.model-unavailable':
    '선택한 AI를 지금 사용할 수 없어 후보를 찾지 않았어요. 모델 설정에서 AI 상태를 확인해 주세요.',
  'encounterReview.request-failed':
    'AI 요청을 완료하지 못해 후보를 찾지 못했어요. 건강 기록은 저장되지 않았어요. 잠시 후 다시 시도해 주세요.',
  'encounterReview.invalid-candidates':
    '생성된 후보를 선택한 전사와 대조해 확인하지 못했어요. 후보나 건강 기록은 저장하지 않았어요. 전사를 직접 확인하거나 새 검토를 시작해 주세요.',
  'encounterReview.review-capacity':
    '검토할 후보가 32개를 넘어 일부만 표시하지 않았어요. 녹음을 나누어 각각 검토해 주세요.',
  'encounterReview.transcript-too-long':
    '전사 구간이 8개를 넘어 후보를 찾지 못했어요. 전사에서 약물 언급과 계획을 직접 확인해 주세요.',
  'encounterReview.no-transcript': '후보를 찾으려면 이 녹음에 전사가 필요해요.',
  'encounterReview.consent-denied':
    '녹음 전사문 전송이 허용되지 않아 후보를 찾지 않았어요. 모델 설정에서 보내는 정보를 확인해 주세요.',
  'candidateDisplay.medication': '약물 언급',
  'candidateDisplay.plan': '계획',
  'candidateDisplay.unknownSpeaker': '화자 알 수 없음',
  'candidateDisplay.revision': '전사 버전 {revision}',
  'candidateDisplay.range':
    '원문 범위 {start}–{end} 녹음 {audioStart}–{audioEnd} ms',
  'candidateDisplay.conflict': '충돌: {description}',
} as const;
