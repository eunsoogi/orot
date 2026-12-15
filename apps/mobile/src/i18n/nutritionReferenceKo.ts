/**
 * Settings > Data sources copy for the bundled public nutrition data (product specification 15.9).
 * The attribution itself comes from `nutritionReferenceManifest.json`, which credits exactly the bundled datasets;
 * the notices must stay identical to the manifest, and a test compares them.
 */
export const nutritionReferenceKo = {
  'settings.dataSources': '데이터 출처',
  'settings.dataSources.nutritionTitle': '음식 및 영양 정보',
  'settings.dataSources.providers': '제공기관 {providers}',
  'settings.dataSources.modifiedOn': '포털 수정일 {date}',
  'settings.dataSources.foodCount': '오롯에 넣은 음식 {count}건',
  'settings.dataSources.useCondition': '이용 조건 {condition}',
  'settings.dataSources.dataVersion': '데이터 버전 {version}',
  'settings.dataSources.openOriginal': '원본 보기',
  'settings.dataSources.openOriginalLabel': '{title} 원본 보기',
  'settings.dataSources.openOriginalError':
    '원본 페이지를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  'settings.dataSources.processingNotice':
    '오롯이 검색에 맞게 일부 항목만 골라 가공했어요. 원본과 다를 수 있어요.',
  'settings.dataSources.affiliationNotice': '제공기관은 오롯과 관계가 없어요.',
  'settings.dataSources.referenceNotice':
    '영양 정보는 참고용이에요. 질환 때문에 식사를 조절하고 있다면 의료진과 상의해 주세요.',
} as const;
