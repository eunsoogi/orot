/**
 * Settings > Data sources copy for the bundled public nutrition data (product specification 15.9).
 * The attribution and notices must stay identical to `nutritionReferenceManifest.json`; a test compares them.
 */
export const nutritionReferenceKo = {
  'settings.dataSources': '데이터 출처',
  'settings.dataSources.nutritionTitle': '음식·영양 정보',
  'settings.dataSources.attribution':
    '식품의약품안전처 「전국통합식품영양성분정보(음식)표준데이터」·「전국통합식품영양성분정보(가공식품)표준데이터」, 농촌진흥청·해양수산부 「전국통합식품영양성분정보(원재료성식품)표준데이터」를 이용했어요.',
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
