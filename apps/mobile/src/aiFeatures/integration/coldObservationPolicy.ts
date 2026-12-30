import type { EvidenceItem } from '@orot/agent-runtime';
import type { EvidenceSourceDocument } from './evidenceRegistry';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  isBulkSensorObservation,
  summarizeProviderObservations,
} from './providerObservationProjection';
import {
  providerRecordFacts,
  providerJsonContent,
} from './providerObservationEvidence';
import { registerCanonicalDocumentPromptEvidence } from './canonicalDocumentPromptEvidence';
import {
  registerCanonicalMedicationPromptEvidence,
  registerCanonicalSensorPromptEvidence,
} from './canonicalMedicationSensorPromptEvidence';
import { isEarlierMaterialForm } from './materialValues';
import {
  recoverPeriodValues,
  recoverRecordValues,
} from './recoverMaterialValues';
import { presentEvidenceSource } from './evidenceSourcePresentation';

export type RecoveredPeriodObserver = (
  item: EvidenceItem,
  /** Absent when the source changed or is gone since the answer read it. */
  document?: Extract<
    EvidenceSourceDocument,
    { sourceKind: 'health_context_period' }
  >,
) => void;

/** Protected checkpoints preserve exact bytes, not permanent permission to replay
 * raw sensor samples. Recompute current allowed projections without rewriting a
 * signed request; incompatible old requests must restart under current policy. */
export async function validateColdObservationPolicy(
  items: readonly EvidenceItem[],
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
  recoveredPeriod?: RecoveredPeriodObserver,
): Promise<void> {
  for (const item of items) {
    if (signal.aborted) throw new Error('Cold sensor validation cancelled.');
    if (item.sourceKind !== 'personal_record') continue;
    const source = await registry.readSource(item, signal);
    if (signal.aborted) throw new Error('Cold sensor validation cancelled.');
    // The answer goes on from the saved material, whatever became of its source.
    if (source.status !== 'available') {
      recoveredPeriod?.(item);
      continue;
    }
    const { document } = source;
    // A later read of this run would add a second form of the same material.
    // Sensor rows have their own exact comparison below.
    if (
      isEarlierMaterialForm(item.content) &&
      !(
        document.sourceKind === 'personal_record' &&
        document.records.some(isBulkSensorObservation)
      )
    )
      throw new Error('The saved health material has an earlier form.');
    if (document.sourceKind === 'health_context_period') {
      recoveredPeriod?.(item, document);
      recoverPeriodValues(item, document, registry);
    }
    if (document.sourceKind !== 'personal_record') continue;
    recoverRecordValues(item, document.records, registry);
    registerCanonicalDocumentPromptEvidence(registry, item, document.records);
    for (const row of document.records)
      if (row.kind === 'medication_definition')
        registerCanonicalMedicationPromptEvidence(registry, item, row);
    // Original-source views can include linked sensor rows even when the chosen
    // primary record is narrative. Inspect the complete local document first.
    if (!document.records.some(isBulkSensorObservation)) continue;
    const original = registry.resolve(item);
    const locator = original?.locator as
      { references?: { evidenceId: string }[] } | undefined;
    const memberIds = new Set(
      locator?.references?.map(reference => reference.evidenceId) ??
        (original ? [original.evidenceId] : []),
    );
    const selected = document.records.filter(record =>
      memberIds.has(record.record.id),
    );
    // Source documents also contain local provenance dependencies. They are not
    // extra members of the provider-visible statistic.
    const records =
      locator?.references && selected.length ? selected : document.records;
    const summaries = summarizeProviderObservations(records).map(
      group => group.content,
    );
    // Group ordinals are turn-local presentation labels, not measurements. A
    // restored member group can be numbered differently when read in isolation.
    // Retain only its protected numeric ordinal.
    if (
      item.content.startsWith('sensor_period_summary: ') &&
      summaries.length === 1
    ) {
      try {
        const saved = JSON.parse(
          item.content.slice('sensor_period_summary: '.length),
        );
        const label = saved.sourceLabel;
        const ordinal =
          typeof label === 'string' && /group_[1-9]\d*$/.exec(label)?.[0];
        // The exact comparison below proves the words before the ordinal.
        if (ordinal)
          summaries[0] = {
            ...summaries[0]!,
            sourceLabel: summaries[0]!.sourceLabel.replace(
              /group_\d+$/,
              ordinal,
            ),
          };
      } catch {
        /* Invalid protected content remains ineligible below. */
      }
    }
    const projectedSensors = summaries.map(summary =>
      providerJsonContent(registry, summary, 'sensor_period_summary: '),
    );
    for (const projected of projectedSensors)
      registerCanonicalSensorPromptEvidence(registry, item, projected);
    const safe = new Set<string>(projectedSensors);
    const facts = providerRecordFacts(records);
    let overview: Record<string, unknown> | undefined;
    try {
      if (item.content.startsWith('health_overview: '))
        overview = JSON.parse(item.content.slice('health_overview: '.length));
    } catch {
      /* A malformed checkpoint cannot receive a projection exemption. */
    }
    if (
      overview &&
      (overview.topic === undefined ||
        [
          'measurements',
          'activity',
          'sleep',
          'medications',
          'symptoms',
          'sensor_summary',
        ].includes(String(overview.topic))) &&
      (overview.selection === undefined ||
        overview.selection === 'bounded_recent_samples_not_exhaustive') &&
      Object.keys(overview).every(key =>
        ['topic', 'selection', 'records', 'sensorSummaries'].includes(key),
      )
    ) {
      const projected = {
        ...(overview.topic === undefined ? {} : { topic: overview.topic }),
        ...(overview.selection === undefined
          ? {}
          : { selection: overview.selection }),
        ...facts,
      };
      safe.add(providerJsonContent(registry, projected, 'health_overview: '));
    }
    safe.add(
      providerJsonContent(registry, {
        source: presentEvidenceSource({
          ...document,
          records: records.filter(row => !isBulkSensorObservation(row)),
        }),
        sensorSummaries: summaries,
      }),
    );
    if (!safe.has(item.content))
      throw new Error(
        'Cold sensor evidence requires a new locally summarized request.',
      );
  }
}
