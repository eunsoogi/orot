import { proveSelectedSleepStageDurations } from './healthPatternSleepStages';
import { compareTimestamps, type HealthObservation } from '@orot/domain';
import { parseRecord, type SqlExecutor } from '@orot/storage';
import {
  overviewSleepStage,
  selectLatestSleepEpisode,
} from '../../routes/overview/overviewSleepEpisode';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import { workInTurns } from '../workInTurns';
import type { HealthPatternSeries } from './healthPatternPairing';
import { selectedPatternMemberLimit } from './healthPatternMemberLimit';
import { readPatternSleepProjection } from './healthPatternSleepAggregate';
import type { SleepNightScope } from './healthPatternSleepNights';
import { healthContextDays, validateHealthContextWindow } from './window';

type SleepMetric =
  | 'asleep-duration'
  | 'bedtime-clock'
  | 'wake-clock'
  | 'deep-sleep-duration'
  | 'rem-sleep-duration';
type Scope = HealthPatternSeries['scope'];
export type SelectedEpisode = Readonly<{
  from: string;
  through: string;
  seconds?: number;
  /** Set only for the meal comparison's wider night scope. */
  nightOf?: string;
  members: readonly HealthObservation[];
}>;
export type SleepOperand = Readonly<{
  scope: Scope;
  metric: SleepMetric;
  sourceKey: string;
  episodes: readonly SelectedEpisode[];
  records: readonly Readonly<{
    kind: 'health_observation';
    record: HealthObservation;
  }>[];
}>;

/** Select only the current, complete single-source episodes matching observed
 * outcome dates. The caller already owns a protected selected-question
 * transaction. No recommendation or provider path can ask for these members. */
export async function readSelectedPatternSleepOperand(
  tx: SqlExecutor,
  scope: Scope,
  metric: SleepMetric,
  outcomeDates: ReadonlySet<string>,
  signal: AbortSignal,
  nights: SleepNightScope = 'overnight',
): Promise<SleepOperand | undefined> {
  if (signal.aborted || !outcomeDates.size || outcomeDates.size > 92) return;
  const { from, to } = validateHealthContextWindow(scope.window);
  if (
    to - from > 92 * 86_400_000 ||
    scope.window.typedHeartRateCategory ||
    scope.window.doseHistory
  )
    return;
  const candidates = await readPatternSleepProjection(
    tx,
    healthContextDays(scope.window),
    scope.window,
    outcomeDates,
    nights,
  );
  if (signal.aborted || !candidates.length) return;
  const ids = candidates.flatMap(episode => episode.lineage?.ids ?? []);
  const expected = new Set(ids);
  const sourceKey = candidates[0]?.lineage?.sourceKey;
  if (
    !sourceKey ||
    !ids.length ||
    ids.length > selectedPatternMemberLimit(scope.window) ||
    expected.size !== ids.length ||
    !candidates.every(episode => episode.lineage?.sourceKey === sourceKey)
  )
    return;
  const { rows } = await readSelectedEvidenceRows(
    tx,
    `SELECT r.id, r.effective_at, r.payload_json FROM health_observations r
     JOIN json_each(?) member ON member.value = r.id
     WHERE ${currentEvidenceCondition('health_observation')}
       AND length(CAST(r.payload_json AS BLOB)) <= 16384
     ORDER BY r.id`,
    [JSON.stringify(ids)],
    signal,
  );
  if (signal.aborted || rows.length !== ids.length) return;
  const byId = new Map<string, HealthObservation>();
  const parsed = await workInTurns(
    rows,
    () => !signal.aborted,
    row => {
      if (
        typeof row.id !== 'string' ||
        !expected.delete(row.id) ||
        typeof row.effective_at !== 'string' ||
        typeof row.payload_json !== 'string'
      )
        return false;
      const record = parseRecord(
        'health_observation',
        JSON.parse(row.payload_json),
      );
      const source = record.provenance.source;
      if (
        record.id !== row.id ||
        compareTimestamps(record.effectiveAt, row.effective_at) !== 0 ||
        !record.endedAt ||
        (record.observationKind !== 'other' &&
          record.observationKind !== 'measurement') ||
        (record.concept !== 'HKCategoryTypeIdentifierSleepAnalysis' &&
          record.concept !== 'sleep') ||
        record.value.kind !== 'text' ||
        source?.system !== 'healthkit' ||
        JSON.stringify([
          source.sourceIdentifier ?? null,
          source.productType ?? null,
          source.device?.model ?? null,
          source.device?.manufacturer ?? null,
          record.provenance.origin,
        ]) !== sourceKey
      )
        return false;
      const stage = overviewSleepStage(record.value.text);
      if (!stage || stage === 'awake') return false;
      byId.set(record.id, record);
    },
  );
  if (!parsed) return;
  const episodes: SelectedEpisode[] = [];
  const complete = await workInTurns(
    candidates,
    () => !signal.aborted,
    candidate => {
      const lineage = candidate.lineage!;
      const members = lineage.ids.map(id => byId.get(id)!);
      const projected = selectLatestSleepEpisode(
        members.map(record => ({
          stage: overviewSleepStage(
            record.value.kind === 'text' ? record.value.text : '',
          )!,
          start: Date.parse(record.effectiveAt),
          end: Date.parse(record.endedAt!),
          source: sourceKey,
        })),
      );
      if (
        !projected ||
        projected.episode.from !== lineage.onset ||
        projected.episode.to !== lineage.through ||
        Math.round(projected.episode.asleepMinutes * 60_000) !==
          Math.round(candidate.asleepSeconds * 1000)
      )
        return false;
      const episodeFrom = members
        .map(record => record.effectiveAt)
        .sort(compareTimestamps)[0]!;
      const through = members
        .map(record => record.endedAt!)
        .sort(compareTimestamps)
        .at(-1)!;
      let seconds =
        metric === 'asleep-duration' ? candidate.asleepSeconds : undefined;
      if (metric === 'deep-sleep-duration' || metric === 'rem-sleep-duration') {
        const stages = proveSelectedSleepStageDurations(projected.episode);
        if (
          !stages ||
          stages.deepSeconds !== candidate.stageSeconds?.deepSeconds ||
          stages.remSeconds !== candidate.stageSeconds?.remSeconds
        )
          return false;
        seconds =
          metric === 'deep-sleep-duration'
            ? stages.deepSeconds
            : stages.remSeconds;
        if (seconds <= 0) return false;
      }
      episodes.push({
        from: episodeFrom,
        through,
        seconds,
        members,
        ...(nights === 'overnight' ? {} : { nightOf: candidate.bedtimeDate }),
      });
    },
    candidate => candidate.lineage!.ids.length,
  );
  if (!complete) return;
  return {
    scope,
    metric,
    sourceKey,
    episodes,
    records: ids.map(id => ({
      kind: 'health_observation',
      record: byId.get(id)!,
    })),
  };
}
