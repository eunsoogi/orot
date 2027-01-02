import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  answerFigureReaders,
  type OpenAnswerRecords,
} from './openAnswerSource';
import type { EvidenceSourceDocument } from './evidenceSourceDocument';
import { fingerprint, stableJson } from './evidenceUtils';
import { addReadableMaterial, readableMaterialText } from './materialValues';

type Receipt = { readonly revision: string };
type Observations = Extract<
  EvidenceSourceDocument,
  { sourceKind: 'personal_record' }
>['records'];
type Dependencies = SavedRecordSummarySource['records'];
type Prepared<R> = {
  readonly retained: R;
  readonly fact: unknown;
  readonly observations: Observations;
  revalidate(signal: AbortSignal): Promise<boolean>;
};

export type RestoreOverviewMetricSource<R, P> = (
  receipt: R,
  signal: AbortSignal,
) => Promise<P | undefined>;

export function boundedOverviewObservations(
  records: Dependencies,
  min: number,
  max: number,
) {
  return (
    records.length >= min &&
    records.length <= max &&
    records.every(record => record.kind === 'health_observation') &&
    new Set(records.map(record => record.id)).size === records.length
  );
}

function sameDependencies(observations: Observations, records: Dependencies) {
  const dependencies = observations.map(row => ({
    kind: row.kind,
    id: row.record.id,
    revision: fingerprint(row.record),
  }));
  const ordered = (rows: Dependencies) =>
    [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return stableJson(ordered(dependencies)) === stableJson(ordered(records));
}

/** A metric declares only its locator, unit, wording and dependency rules.
 * Registration and restoration keep the same exact-reference handoff. */
export function createOverviewMetricEvidence<
  R extends Receipt,
  P extends Prepared<R>,
>(spec: {
  decode(value: unknown): R | undefined;
  isKind(value: unknown): boolean;
  prefix(receipt: R): string;
  unit(receipt: R): string;
  label(receipt: R): string;
  validRecords(source: SavedRecordSummarySource): boolean;
  matches?(observations: Observations, records: Dependencies): boolean;
}) {
  const locator = (value: unknown) =>
    Boolean(
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'kind' in value &&
      spec.isKind(value.kind),
    );

  function validReference(reference: EvidenceReference) {
    const receipt = spec.decode(reference.locator);
    const id = receipt && spec.prefix(receipt) + receipt.revision;
    return Boolean(
      receipt &&
      reference.sourceKind === 'personal_record' &&
      reference.sourceId === id &&
      reference.evidenceId === id &&
      reference.sourceRevision === receipt.revision &&
      reference.evidenceRevision === receipt.revision &&
      reference.reviewState === 'unknown' &&
      reference.effectiveTime === null &&
      reference.unit === spec.unit(receipt),
    );
  }
  const validSource = (source: SavedRecordSummarySource) =>
    validReference(source.reference) && spec.validRecords(source);
  const typedContent = (prepared: P) =>
    spec.label(prepared.retained) + ': ' + JSON.stringify(prepared.fact);
  const content = (prepared: P) => readableMaterialText(typedContent(prepared));

  function register(
    registry: LocalEvidenceReferenceRegistry,
    prepared: P,
    open?: OpenAnswerRecords,
    original?: EvidenceReference,
  ) {
    const { retained } = prepared;
    const id = spec.prefix(retained) + retained.revision;
    return addReadableMaterial(registry, {
      reference: original ?? {
        sourceKind: 'personal_record',
        sourceId: id,
        sourceRevision: retained.revision,
        evidenceId: id,
        evidenceRevision: retained.revision,
        locator: retained,
        unit: spec.unit(retained),
        effectiveTime: null,
        reviewState: 'unknown',
      },
      content: typedContent(prepared),
      ...answerFigureReaders(prepared.observations, prepared.revalidate, open),
    });
  }

  async function restore(
    source: SavedRecordSummarySource,
    registry: LocalEvidenceReferenceRegistry,
    read: RestoreOverviewMetricSource<R, P> | undefined,
    signal: AbortSignal,
  ) {
    if (!read || signal.aborted || !validSource(source)) return;
    const receipt = spec.decode(source.reference.locator)!;
    try {
      const prepared = await read(receipt, signal);
      if (
        !prepared ||
        signal.aborted ||
        stableJson(prepared.retained) !== stableJson(receipt)
      )
        return;
      if (
        !(spec.matches ?? sameDependencies)(
          prepared.observations,
          source.records,
        )
      )
        return;
      return register(registry, prepared, undefined, source.reference);
    } catch {
      // A restored source is unavailable when exact current membership fails.
    }
  }
  return { locator, validReference, validSource, content, register, restore };
}
