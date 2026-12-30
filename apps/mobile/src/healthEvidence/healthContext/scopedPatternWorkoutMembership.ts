import type { SqlExecutor } from '@orot/storage';
import {
  scopedRowPredicate,
  scopedPhysicalRowSource,
  bindScopedSqlParameters,
} from './scopedMutationSql';
import {
  capturePatternMembership,
  patternMembershipSignal,
} from './scopedPatternMembership';
import { readScopedObservationMembers } from './readScopedObservationMembers';

type Query = (rowSource: string, includeCurrent: boolean) => string;

/** Direct row content is only current admitted evidence. A separately
 * evaluated exact stock canonical identity watches aliases suppressed by
 * the old/new event row, without treating hidden unrelated alias edits
 * as visible content changes. */
export async function capturePatternWorkoutMembership(
  tx: SqlExecutor,
  calendar: string,
  membershipQuery: Query,
  aliasDependencyQuery: Query,
) {
  if (!patternMembershipSignal(tx)) return;
  const input = {
    table: 'health_observations',
    recordKind: 'health_observation' as const,
    parameters: [calendar],
  };
  const row = scopedRowPredicate({ ...input, query: membershipQuery });
  const aliases = scopedRowPredicate({
    ...input,
    markerVisibility: 'staleness-only',
    query: aliasDependencyQuery,
  });
  await capturePatternMembership(
    tx,
    'workout',
    [calendar],
    (key, signal) =>
      readScopedObservationMembers(
        tx,
        membershipQuery('health_observations', true),
        [calendar],
        signal,
        key,
      ),
    [
      row,
      {
        ...aliases,
        updates: (oldAlias, newAlias, bind) => {
          const old = bindScopedSqlParameters(
            aliasDependencyQuery(scopedPhysicalRowSource(oldAlias), true),
            bind,
          );
          const next = bindScopedSqlParameters(
            aliasDependencyQuery(scopedPhysicalRowSource(newAlias), true),
            bind,
          );
          const changed =
            'EXISTS (SELECT id FROM (' +
            old +
            ') EXCEPT SELECT id FROM (' +
            next +
            ')) OR EXISTS (SELECT id FROM (' +
            next +
            ') EXCEPT SELECT id FROM (' +
            old +
            '))';
          return (
            'CASE WHEN json_valid(' +
            oldAlias +
            '.payload_json) AND json_valid(' +
            newAlias +
            '.payload_json) THEN (' +
            changed +
            ') ELSE NULL END'
          );
        },
      },
    ],
  );
}
