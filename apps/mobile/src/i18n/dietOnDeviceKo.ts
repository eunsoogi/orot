/**
 * Meal menu analysis copy for a route whose photos never leave this iPhone (Apple
 * Intelligence on device). These replace every transfer wording ("보내", "전송",
 * "받는 곳") of the remote copy, so an on-device analysis never reads as a send.
 */
export const dietOnDeviceKo = {
  'diet.analysis.recipientLabelOnDevice': '분석하는 곳',
  'diet.analysis.analyzingOnDevice':
    '기기 안의 {provider}가 사진에서 메뉴를 찾고 있어요',
  'diet.analysis.photosAnalyzingOnDevice': '사진 {count}장 분석 중',
  'diet.analysis.photosReachedOnDevice': '사진 {count}장 중 {done}장 분석 중',
  'settings.dietMenuAuto.unavailable':
    '지금은 선택한 AI로 사진을 분석할 수 없어요. 기기의 iOS 버전이나 AI 연결 상태를 확인해 주세요.',
} as const;
