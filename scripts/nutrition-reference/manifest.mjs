import { SCHEMA_VERSION } from './database.mjs';
import { USE_CONDITION, USE_CONDITION_LABEL } from './sources.mjs';

/**
 * Builds the manifest that ships next to the bundled nutrition reference database.
 *
 * The app reads it for the Settings data-source screen (dataset names, providers, versions, use condition, and
 * original links). CI reads it to confirm the committed database is the one the manifest describes. Reviewers
 * read the counts and format statistics to check the refinement rules against the real files.
 */

export const ATTRIBUTION =
  '식품의약품안전처 「전국통합식품영양성분정보(음식)표준데이터」·「전국통합식품영양성분정보(가공식품)표준데이터」, ' +
  '농촌진흥청·해양수산부 「전국통합식품영양성분정보(원재료성식품)표준데이터」를 이용했어요.';

const MEASURED_SERVING = /^\d+(\.\d+)?\s?(g|ml)$/i;

/** Counts how serving texts are written so the serving-selection rules can be checked against real data. */
export function servingFormatStats(entries, kind) {
  const stats = { measured: 0, freeText: 0, missing: 0 };
  for (const entry of entries) {
    if (entry.kind !== kind) continue;
    const text = entry.servingReference ?? entry.foodWeight;
    if (text === null) stats.missing += 1;
    else if (MEASURED_SERVING.test(text)) stats.measured += 1;
    else stats.freeText += 1;
  }
  return stats;
}

function nutrientBasisCounts(entries, kind) {
  const counts = {};
  for (const entry of entries) {
    if (entry.kind === kind)
      counts[entry.nutrientBasis ?? 'missing'] =
        (counts[entry.nutrientBasis ?? 'missing'] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}

export function buildManifest({
  report,
  entries,
  dataVersion,
  indexMode,
  downloadedOn,
  database,
  measurements,
}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    dataVersion,
    useCondition: USE_CONDITION,
    useConditionLabel: USE_CONDITION_LABEL,
    attribution: ATTRIBUTION,
    processingNotice: '오롯이 검색에 맞게 일부 항목만 골라 가공했어요. 원본과 다를 수 있어요.',
    affiliationNotice: '제공기관은 오롯과 관계가 없어요.',
    referenceNotice:
      '영양 정보는 참고용이에요. 질환 때문에 식사를 조절하고 있다면 의료진과 상의해 주세요.',
    datasets: report.map(({ dataset, files, sourceRows, dropped, keptRows }) => ({
      id: dataset.id,
      portalId: dataset.portalId,
      title: dataset.title,
      providers: dataset.providers,
      portalModifiedOn: dataset.portalModifiedOn,
      pageUrl: dataset.pageUrl,
      useCondition: USE_CONDITION,
      sourceRows,
      keptRows,
      droppedRows: dropped,
      nutrientBasis: nutrientBasisCounts(entries, dataset.kind),
      servingFormats: servingFormatStats(entries, dataset.kind),
      files: files.map((file) => ({
        originalName: file.originalName,
        provider: file.provider,
        fileDataId: file.fileDataId,
        fileModifiedOn: file.fileModifiedOn,
        downloadUrl: file.downloadUrl,
        downloadedOn,
        byteCount: file.byteCount,
        sha256: file.sha256,
        sourceRows: file.sourceRows,
        // Use-condition terms written inside the file itself; 0 means no conflicting in-file notice.
        restrictionTermMatches: file.restrictionTermMatches,
      })),
    })),
    database: {
      fileName: database.fileName,
      byteCount: database.byteCount,
      sha256: database.sha256,
      indexMode,
      foodRows: entries.length,
    },
    measurements,
  };
}
