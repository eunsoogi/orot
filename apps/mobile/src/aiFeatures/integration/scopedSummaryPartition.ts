import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import { isObject } from '../../ragConversation/taskHistory';
import { sourceBoundDocument } from '../../diseaseHypotheses/sourceBoundDocumentSections';

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  isObject(value);

/** A result-limited document page is not a failed or incomplete health scan.
 * Admit it only if every scoped source is an exact returned document owned by
 * this run. Keep the original coverage for the final whole-summary validator. */
export function hasScopedSummaryCoverage(
  input: TaskResponderInput,
  ownsDocument?: (item: EvidenceItem) => boolean,
) {
  return input.evidence.coverage.every(row => {
    if (row.unavailable || row.gaps.length) return false;
    if (!row.truncated) return true;
    if (
      !ownsDocument ||
      row.sourceKind !== 'personal_record' ||
      !row.searchedSourceIds.length ||
      !row.returnedCount ||
      !row.resultLimit ||
      row.returnedCount > row.resultLimit
    )
      return false;
    const ids = new Set(row.searchedSourceIds);
    const returned = input.evidence.items.filter(
      item => item.sourceKind === row.sourceKind && ids.has(item.sourceId),
    );
    return (
      returned.length === row.returnedCount &&
      new Set(returned.map(item => item.sourceId)).size === ids.size &&
      returned.every(item => sourceBoundDocument(item) && ownsDocument(item))
    );
  });
}

/** An omitted document is a valid selector value for a private subgroup,
 * not an independently publishable report. The merged response is still
 * validated normally against all original inputs. */
export function isScopedDocumentOmission(
  value: JsonValue,
  input: TaskResponderInput,
  ownsDocument?: (item: EvidenceItem) => boolean,
) {
  const [item] = input.evidence.items;
  return Boolean(
    ownsDocument &&
    item &&
    input.evidence.items.length === 1 &&
    input.research?.canRequestEvidence === false &&
    input.resultPartition?.sourceKind === 'personal_record' &&
    input.resultPartition.total > 1 &&
    sourceBoundDocument(item) &&
    ownsDocument(item) &&
    isJsonObject(value) &&
    Object.keys(value).length === 2 &&
    isJsonObject(value.recordSummaries) &&
    Object.keys(value.recordSummaries).length === 0 &&
    isJsonObject(value.documentSummaries) &&
    Object.keys(value.documentSummaries).length === 1 &&
    value.documentSummaries[item.evidenceId] === 'omit',
  );
}

/** Split only fully witnessed app-owned selectors. Each local writer owns one
 * source; checked-empty health topics stay on the merged validation input. */
export function scopedSummaryPartition(
  input: TaskResponderInput,
  properties: JsonValue | undefined,
  owns: (item: EvidenceItem) => boolean,
  ownsDocument?: (item: EvidenceItem) => boolean,
) {
  if (!isJsonObject(properties)) return;
  const summaries = properties.recordSummaries;
  const documents = properties.documentSummaries;
  if (
    !isJsonObject(summaries) ||
    !isJsonObject(summaries.properties) ||
    (documents !== undefined &&
      (!isJsonObject(documents) || !isJsonObject(documents.properties))) ||
    properties.sections ||
    input.evidence.conflicts.length ||
    !hasScopedSummaryCoverage(input, ownsDocument) ||
    !input.evidence.items.every(owns)
  )
    return;
  const requiredRecords = summaries.properties;
  const requiredDocuments =
    isJsonObject(documents) && isJsonObject(documents.properties)
      ? documents.properties
      : {};
  const relevant = input.evidence.items.filter(
    item =>
      Object.hasOwn(requiredRecords, item.evidenceId) ||
      Object.hasOwn(requiredDocuments, item.evidenceId),
  );
  if (
    !relevant.length ||
    relevant.length !==
      Object.keys(requiredRecords).length +
        Object.keys(requiredDocuments).length ||
    relevant.some(
      item =>
        Boolean(sourceBoundDocument(item)) !==
        Object.hasOwn(requiredDocuments, item.evidenceId),
    )
  )
    return;
  const ids = relevant.map(item => item.evidenceId);
  const coverageOnly = input.evidence.items.filter(
    item => !ids.includes(item.evidenceId),
  );
  if (
    coverageOnly.some(
      item =>
        sourceBoundDocument(item) ||
        !input.evidence.coverage.some(
          row =>
            row.sourceKind === item.sourceKind &&
            row.searchedSourceIds.includes(item.sourceId),
        ),
    )
  )
    return;
  return {
    ids,
    coverageOnlyIds: coverageOnly.map(item => item.evidenceId),
    mergeValues(values: readonly JsonValue[]) {
      if (values.length !== ids.length)
        throw new Error('Incomplete scoped Summary values.');
      const recordSummaries: Array<readonly [string, JsonValue]> = [];
      const documentSummaries: Array<readonly [string, JsonValue]> = [];
      values.forEach((value, index) => {
        const id = ids[index];
        if (!id || !isJsonObject(value) || value.coverageNotes !== undefined)
          throw new Error('Invalid scoped Summary value.');
        const records = value.recordSummaries;
        const docs = value.documentSummaries;
        if (!isJsonObject(records))
          throw new Error('Invalid scoped Summary record selection.');
        if (Object.hasOwn(requiredDocuments, id)) {
          if (
            Object.keys(records).length !== 0 ||
            !isJsonObject(docs) ||
            Object.keys(docs).length !== 1 ||
            !Object.hasOwn(docs, id)
          )
            throw new Error('Invalid scoped Summary document selection.');
          documentSummaries.push([id, docs[id]!]);
        } else {
          if (
            docs !== undefined ||
            Object.keys(records).length !== 1 ||
            !Object.hasOwn(records, id)
          )
            throw new Error('Invalid scoped Summary record selection.');
          recordSummaries.push([id, records[id]!]);
        }
      });
      return {
        recordSummaries: Object.fromEntries(recordSummaries),
        ...(documents !== undefined
          ? { documentSummaries: Object.fromEntries(documentSummaries) }
          : {}),
      };
    },
  };
}
