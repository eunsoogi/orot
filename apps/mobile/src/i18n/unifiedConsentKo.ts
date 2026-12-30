/** Copy for the unified consent sheet, the consent row of the settings and the notices. */
export const unifiedConsentKo = {
  'inferenceDisclosure.all': '전체 동의',
  'inferenceDisclosure.required': '필수',
  'inferenceDisclosure.transferItem': '외부 AI 전송 동의',
  'inferenceDisclosure.literatureItem': '외부 검색 전송 동의',
  'inferenceDisclosure.viewAll': '전체 보기',
  'inferenceDisclosure.viewAllLabel': '{item} 전체 보기',
  'inferenceDisclosure.withdraw':
    '동의 내용은 설정 > 개인정보 처리방침에서 언제든 철회할 수 있어요.',
  'inferenceDisclosure.agree': '동의',
  'inferenceDisclosure.requiredHint':
    '필수 항목을 모두 선택해야 동의할 수 있어요.',
  'settings.externalTransfer': 'AI 외부전송',
  'settings.externalTransferSummary':
    '외부 전송 동의는 모델 설정을 저장할 때 한 번에 받아요. 동의를 철회했거나 받는 곳·계정·보내는 정보의 종류와 범위가 달라지면 다음 저장에서 다시 물어요. 동의 내역에는 전송 원문 대신 해시값만 저장해요.',
  'settings.externalTransferPrivacy':
    '기기 내 모델로만 분석할 때는 개인정보를 외부로 전송하지 않아요. 외부 AI를 사용하면 질문과 동의한 범위의 기록·첨부 자료가 선택한 AI 서비스로 전송돼요. 받는 곳과 범위는 모델 설정을 저장할 때 동의 화면에서 확인하고, 동의는 설정 > 개인정보 처리방침에서 철회할 수 있어요.',
  'unifiedConsent.overseasTransferTitle': '개인정보 국외 이전 동의',
  'unifiedConsent.managementCaption':
    '동의는 모델 설정에서 모델을 저장할 때 해요. 선택을 풀면 국외 이전 동의와 저장된 외부 전송 동의가 모두 철회돼요.',
  'unifiedConsent.linkOpenError':
    '외부 안내 페이지를 열지 못했어요. 나중에 다시 시도해 주세요.',
  'unifiedConsent.choicesUnreadable':
    '선택한 내용을 읽지 못했어요. 화면을 다시 열어 주세요.',
  'unifiedConsent.choiceUnsaved': '선택을 저장하지 못했어요. 다시 눌러 주세요.',
} as const;
