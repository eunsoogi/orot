/**
 * Meal menu analysis copy for a route whose photos never leave this iPhone (Apple
 * Intelligence on device). These replace every transfer wording ("보내", "전송",
 * "받는 곳") of the remote copy, so an on-device analysis never reads as a send.
 */
export const dietOnDeviceKo = {
  'diet.consent.titleOnDevice': '기기 안 식단 사진 분석 동의',
  'diet.consent.recipientOnDevice': '분석하는 곳',
  'diet.consent.sentOnDevice': '분석하는 것',
  'diet.consent.notSentOnDevice': '분석에 쓰지 않는 것',
  'diet.consent.cautionOnDevice':
    '사진은 이 iPhone 밖으로 나가지 않고 기기 안의 Apple Intelligence가 분석해요.',
  'diet.consent.futureOnDevice':
    '동의하면 식사를 등록할 때마다 기기 안에서 사진을 자동으로 분석해 메뉴를 찾아요. 설정에서 언제든 끌 수 있어요.',
  'diet.analysis.recipientLabelOnDevice': '분석하는 곳',
  'diet.analysis.analyzingOnDevice':
    '기기 안의 {provider}가 사진에서 메뉴를 찾고 있어요',
  'diet.analysis.photosAnalyzingOnDevice': '사진 {count}장 분석 중',
  'diet.analysis.photosFirstThreeOnDevice':
    '사진 {count}장 중 앞의 3장 분석 중',
  'settings.dietMenuAuto.infoOnDevice':
    '새 식사를 등록하면 저장한 사진(식사당 최대 3장)을 기기 안의 Apple Intelligence가 분석해 메뉴 이름을 자동으로 채워요. 사진은 이 iPhone 밖으로 나가지 않아요.',
  'settings.dietMenuAuto.pendingOnDevice':
    '다음 등록 때 기기 안 분석 동의를 확인해요.',
  'settings.dietMenuAuto.offOnDevice':
    '꺼짐 · 켤 때 기기 안 분석 동의를 확인하고, 꺼져 있어도 식사 화면에서 직접 찾을 수 있어요.',
  'settings.dietMenuAuto.unavailable':
    '지금은 선택한 AI로 사진을 분석할 수 없어요. 기기의 iOS 버전이나 AI 연결 상태를 확인해 주세요.',
} as const;
