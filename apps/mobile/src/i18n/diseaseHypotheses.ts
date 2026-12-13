/** Korean catalog entries for disease hypothesis presentation and safety context. */
export const diseaseHypothesesKo = {
  'diseaseHypotheses.summaryTitle': '증상 정리',
  'diseaseHypotheses.summaryGenerate': '증상과 기록 요약하기',
  'diseaseHypotheses.summaryRetry': '요약 다시 시도하기',
  'diseaseHypotheses.consentRequired':
    '외부 전송이 허용되지 않아 요청을 중단했어요. 모델 설정에서 선택한 AI의 보내는 정보를 확인하고 동의해 주세요.',
  'diseaseHypotheses.summaryError':
    '기록을 요약하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'diseaseHypotheses.summaryInsufficient':
    '조회한 기록만으로는 요약을 만들기 어려워요. 조회 기간과 기록을 확인해 주세요.',
  'diseaseHypotheses.summaryExplanation':
    '기록된 증상과 측정값의 변화, 날짜와 빠진 정보를 정리해요. 질환이나 원인을 추정하지 않아요.',
  'diseaseHypotheses.summaryScope':
    '조회한 일부 기록의 요약이에요. 질환 평가나 진단 결과가 아니에요.',
  'diseaseHypotheses.summaryCoverageNote':
    '이번 요약에 제공된 기록에는 주관적인 증상 기록이 포함되지 않았어요.',
  'diseaseHypotheses.title': '질환 가능성 살펴보기',
  'diseaseHypotheses.explanation':
    '앱에 저장된 근거를 바탕으로 검토할 가능성을 정리해요. 진단이나 약 변경 안내가 아니에요.',
  'diseaseHypotheses.generate': '가능성 살펴보기',
  'diseaseHypotheses.loading': '근거를 확인하고 있어요.',
  'diseaseHypotheses.insufficient':
    '현재 자료만으로는 가능성을 정리하기 어려워요. 더 많은 기록이나 근거가 필요해요.',
  'diseaseHypotheses.unsupportedInput':
    '선택한 AI가 이 요청에 응답할 수 없어요. 기록 부족을 뜻하지는 않아요. 기록을 의료진과 함께 확인해 주세요.',
  'diseaseHypotheses.safetyRefusal':
    '선택한 AI가 안전 정책에 따라 이 요청에 응답하지 않았어요. 기록 부족이나 앱 오류를 뜻하지는 않아요. 다른 AI를 선택하거나 기록을 의료진과 함께 확인해 주세요.',
  'diseaseHypotheses.selectProvider': '다른 AI 선택',
  'diseaseHypotheses.error':
    '가능성을 정리하지 못했어요. 잠시 후 다시 시도해 주세요.',
  'diseaseHypotheses.uncertainty': '불확실한 점',
  'diseaseHypotheses.missingData': '더 필요한 정보',
  'diseaseHypotheses.supporting': '뒷받침하는 근거',
  'diseaseHypotheses.contrary': '반대되거나 맞지 않는 근거',
  'diseaseHypotheses.noContrary':
    '확인된 반대 근거가 없어요. 자료가 없다는 뜻은 아니에요.',
  'diseaseHypotheses.source': '원문 근거 열기 · {sourceId}',
  'diseaseHypotheses.retry': '다시 시도하기',
  'diseaseHypotheses.noAdditionalInfo': '확인된 추가 정보가 없어요.',
  'diseaseHypotheses.savedSummary': '저장된 요약 보기',
} as const;
