import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';
import type {
  HealthContextWindow,
  HealthContextDay,
} from '../../healthEvidence/healthContext/types';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  patternScopedSelection,
  type PatternMembershipKind,
} from '../../healthEvidence/healthContext/scopedPatternMembership';
import { readSelectedPatternBodyMassOperand } from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import type {
  HealthPatternQuestionOwner,
  Selection,
} from './selectedHealthPatternTypes';

type Scope = Parameters<HealthPatternQuestionOwner['readSelectedSeries']>[1];
type SelectedStockRead = {
  database: SqlDatabase;
  owner: ProtectedPatternOwner;
  input: Selection;
  plan: HealthPatternPlan;
  scope: Scope;
  topics: readonly PatternMembershipKind[];
};

/** Preserve the stock caller's existing period and cutoff admission. */
export function selectedPatternStockWindow(
  window: HealthContextWindow,
  maximumDays: 57 | 92,
  excludesCutoff = false,
) {
  const validated = validateHealthContextWindow(window);
  if (
    validated.to - validated.from > maximumDays * 86_400_000 ||
    (excludesCutoff && window.dataAvailableThrough) ||
    window.typedHeartRateCategory ||
    window.doseHistory
  )
    return;
  return validated;
}

/** The same complete civil-day stock cohort with one original native receipt. */
export async function readSelectedPatternWholeDaySnapshot<T>(
  { database, owner, input, plan, scope, topics }: SelectedStockRead,
  read: (
    tx: SqlExecutor,
    current: () => boolean,
    signal: AbortSignal,
    days: HealthContextDay[],
  ) => Promise<T | undefined>,
) {
  if (!selectedPatternStockWindow(scope.window, 57))
    return { status: 'non-comparable' } as const;
  const days = healthContextDays(scope.window).filter(day => !day.partial);
  return readProtectedPatternSnapshot(
    database,
    owner,
    input,
    async (tx, current, signal) => {
      if (!days.length) return;
      return read(tx, current, signal, days);
    },
    patternScopedSelection(plan.id, scope.window, topics),
  );
}

type BodyMassOperand = NonNullable<
  Awaited<ReturnType<typeof readSelectedPatternBodyMassOperand>>
>;

/** Sleep and next-workout alignment begin with the same exact measured mass
 * operand before selecting their own day relation and cohort. */
export function readSelectedPatternMassSnapshot<T>(
  { database, owner, input, plan, scope, topics }: SelectedStockRead,
  read: (
    tx: SqlExecutor,
    current: () => boolean,
    signal: AbortSignal,
    mass: BodyMassOperand,
  ) => Promise<T | undefined>,
) {
  return readProtectedPatternSnapshot(
    database,
    owner,
    input,
    async (tx, current, signal) => {
      const mass = await readSelectedPatternBodyMassOperand(tx, scope, signal);
      if (!mass || !current()) return;
      return read(tx, current, signal, mass);
    },
    patternScopedSelection(plan.id, scope.window, topics),
  );
}
