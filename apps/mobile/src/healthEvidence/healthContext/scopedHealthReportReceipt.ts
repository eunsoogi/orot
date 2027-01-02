import { retireScopedHealthLiveProof } from './scopedHealthLiveProof';
import type { ScopedEvidenceMutationWitness } from './scopedEvidenceMutation';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { healthContextRevision } from './scope';
import {
  createScopedEvidenceReceipt,
  type ScopedEvidenceReceipt,
  type ScopedEvidenceGroupSpec,
} from './scopedEvidenceProof';
import type { ScopedHealthMembers } from './scopedHealthMembers';
import type { HealthContextReport, HealthContextTopic } from './types';

const receipts = new WeakMap<HealthContextReport, ScopedEvidenceReceipt>();
export const scopedHealthReportReceipt = (report: HealthContextReport) =>
  receipts.get(report);
export function retireScopedHealthReportReceipt(report: HealthContextReport) {
  receipts.delete(report);
  retireScopedHealthLiveProof(report);
}

function expectedGroups(
  topic: HealthContextTopic,
  report: HealthContextReport,
): readonly ScopedEvidenceGroupSpec[] {
  const group = (
    key: string,
    kind: ScopedEvidenceGroupSpec['kinds'][number],
  ) => ({ key, kinds: [kind] });
  switch (topic) {
    case 'measurements':
      return report.window.typedHeartRateCategory !== undefined
        ? [group('typed_heart_rate', 'health_observation')]
        : [
            group('measurements', 'health_observation'),
            group('heart_workouts', 'health_observation'),
            group('heart_samples', 'health_observation'),
          ];
    case 'activity':
      return [group('activity', 'health_observation')];
    case 'sleep':
      return [group('sleep', 'health_observation')];
    case 'symptoms':
      return [group('symptoms', 'symptom_entry')];
    case 'medications':
      return [
        group('medication_definitions', 'medication_definition'),
        group('medication_assertions', 'medication_assertion'),
        group('dose_events', 'dose_event'),
        ...(report.window.doseHistory
          ? [
              group('dose_history_events', 'dose_event'),
              group('dose_history_definitions', 'medication_definition'),
              group('dose_history_assertions', 'medication_assertion'),
              ...(report.window.doseHistory.medicationName !== undefined
                ? [
                    group('named_dose_definitions', 'medication_definition'),
                    group('named_dose_assertions', 'medication_assertion'),
                  ]
                : []),
            ]
          : []),
      ];
  }
}

/** Receipt stays local to the exact stock report object. Never hand it to a
 * provider, encode it in a scope, or mint a replacement from equal aggregates. */
export function attachScopedHealthReportReceipt(
  owner: object,
  epoch: number,
  topic: HealthContextTopic,
  report: HealthContextReport,
  members: ScopedHealthMembers,
  mutationWitness?: ScopedEvidenceMutationWitness,
) {
  if (
    members.signal.aborted ||
    report.limitations.some(
      value =>
        value === 'quantity_sensor_series_limit_reached' ||
        value === 'medication_catalog_limit_reached' ||
        value === 'typed_heart_rate_unavailable' ||
        value === 'typed_heart_rate_scope_too_large',
    )
  )
    return;
  const expected = expectedGroups(topic, report);
  const groups = expected.map(value => members.groups.get(value.key));
  if (groups.some(value => value === undefined)) return;
  const {
    window,
    days,
    quantities,
    medications,
    doseHistory,
    typedHeartRate,
    sleep,
    symptoms,
    limitations,
  } = report;
  const scope = {
    kind: 'health_context_period',
    version: 1,
    topic,
    window,
  } as const;
  const receipt = createScopedEvidenceReceipt({
    owner,
    epoch,
    mutationWitness,
    selector: [
      topic,
      window.fromInclusive,
      window.toExclusive,
      window.timeZone,
      window.dataAvailableThrough ?? null,
      window.typedHeartRateCategory ?? null,
      window.doseHistory
        ? [
            window.doseHistory.medicationName ?? null,
            window.doseHistory.page,
            window.doseHistory.pageSize,
          ]
        : null,
    ],
    expectedGroups: expected,
    groups: groups.filter(
      (value): value is NonNullable<typeof value> => value !== undefined,
    ),
    facts: [
      healthContextRevision(scope, report),
      stableJson({
        window,
        days,
        quantities,
        medications,
        ...(doseHistory ? { doseHistory } : {}),
        ...(typedHeartRate ? { typedHeartRate } : {}),
        sleep,
        symptoms,
        limitations,
      }),
    ],
    coverage: [stableJson(days), limitations],
  });
  if (receipt) receipts.set(report, receipt);
}
