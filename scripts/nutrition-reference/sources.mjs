/**
 * Public nutrition datasets that may be bundled as the on-device food reference.
 *
 * Every dataset comes from the Korean public data portal (data.go.kr) as a file download. The portal metadata of
 * each file states the use condition "이용허락범위 제한 없음"; the app still credits every providing agency.
 * `kind` is the search tie-break order from the product specification: dishes, then raw ingredients, then
 * processed products. Each kind can be switched off at build time so one dataset can be withheld without
 * blocking the others.
 */

export const USE_CONDITION = '이용허락범위 제한 없음';
export const USE_CONDITION_LABEL = '이용허락범위 제한 없음 (공공데이터포털)';

const fileDownloadUrl = (atchFileId) =>
  `https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${atchFileId}&fileDetailSn=1`;

export const FOOD_KINDS = Object.freeze({ dish: 0, raw: 1, processed: 2 });

export const DATASETS = Object.freeze([
  {
    id: 'dish',
    kind: FOOD_KINDS.dish,
    portalId: '15100070',
    title: '전국통합식품영양성분정보(음식)표준데이터',
    providers: ['식품의약품안전처'],
    portalModifiedOn: '2026-12-01',
    pageUrl: 'https://www.data.go.kr/data/15100070/standard.do',
    files: [
      {
        name: 'food_15100070.csv',
        originalName: '식품의약품안전처_통합식품영양성분정보(음식)_20261125.csv',
        provider: '식품의약품안전처',
        fileDataId: 'uddi:a26313a5-a7a5-4172-b548-b439959b1255',
        fileModifiedOn: '2026-11-30',
        downloadUrl: fileDownloadUrl('FILE_000000007775000'),
      },
    ],
  },
  {
    id: 'raw',
    kind: FOOD_KINDS.raw,
    portalId: '15100065',
    title: '전국통합식품영양성분정보(원재료성식품)표준데이터',
    providers: ['농촌진흥청', '해양수산부'],
    portalModifiedOn: '2026-03-03',
    pageUrl: 'https://www.data.go.kr/data/15100065/standard.do',
    files: [
      {
        name: 'raw_rda_15100065.csv',
        originalName: '농촌진흥청_국립식량과학원_통합식품영양성분정보(원재료성식품)_20251223.csv',
        provider: '농촌진흥청 국립식량과학원',
        fileDataId: 'uddi:877c64b6-ac35-4d11-bac2-bcd5a1343280',
        fileModifiedOn: '2025-12-24',
        downloadUrl: fileDownloadUrl('FILE_000000003572446'),
      },
      {
        name: 'raw_nifs_15100065.csv',
        originalName: '해양수산부_국립수산과학원_통합식품영양성분정보(원재료성식품)_20260113.csv',
        provider: '해양수산부 국립수산과학원',
        fileDataId: 'uddi:d0c4b17e-5a1e-4ec4-8346-9ae3ae74d598',
        fileModifiedOn: '2026-02-13',
        downloadUrl: fileDownloadUrl('FILE_000000003585818'),
      },
    ],
  },
  {
    id: 'processed',
    kind: FOOD_KINDS.processed,
    portalId: '15100066',
    title: '전국통합식품영양성분정보(가공식품)표준데이터',
    providers: ['식품의약품안전처'],
    portalModifiedOn: '2026-12-01',
    pageUrl: 'https://www.data.go.kr/data/15100066/standard.do',
    files: [
      {
        name: 'processed_15100066.csv',
        originalName: '식품의약품안전처_통합식품영양성분정보(가공식품)_20261124.csv',
        provider: '식품의약품안전처',
        fileDataId: 'uddi:b0d31342-098b-42b8-b8e2-e8b892c8cfa3',
        fileModifiedOn: '2026-11-30',
        downloadUrl: fileDownloadUrl('FILE_000000007773884'),
      },
    ],
  },
]);

/** Nutrient columns in storage order; units follow the source headers and the stored value is unit x 100. */
export const NUTRIENTS = Object.freeze([
  { key: 'energyKcal', column: '에너지(kcal)' },
  { key: 'carbohydrateG', column: '탄수화물(g)' },
  { key: 'proteinG', column: '단백질(g)' },
  { key: 'fatG', column: '지방(g)' },
  { key: 'sugarsG', column: '당류(g)' },
  { key: 'fiberG', column: '식이섬유(g)' },
  { key: 'sodiumMg', column: '나트륨(mg)' },
  { key: 'cholesterolMg', column: '콜레스테롤(mg)' },
  { key: 'saturatedFatG', column: '포화지방산(g)' },
  { key: 'transFatG', column: '트랜스지방산(g)' },
]);

/** Selects the datasets named in a comma-separated `--include` value, rejecting unknown names. */
export function selectDatasets(include) {
  if (!include) return DATASETS.slice();
  const wanted = include
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const unknown = wanted.filter((name) => !DATASETS.some((dataset) => dataset.id === name));
  if (unknown.length) throw new Error(`Unknown nutrition dataset: ${unknown.join(', ')}`);
  return DATASETS.filter((dataset) => wanted.includes(dataset.id));
}

/** Data version: `kr-food-<latest portal modification date among the bundled datasets>`. */
export function dataVersion(datasets) {
  const latest = datasets
    .map((dataset) => dataset.portalModifiedOn)
    .sort()
    .at(-1);
  return `kr-food-${latest}`;
}
