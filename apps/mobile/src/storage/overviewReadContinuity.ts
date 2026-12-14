import type { SqlDatabase } from '@orot/storage';

export type OverviewReadContinuity = (() => Promise<boolean>) & {
  /** Positive same-owner check for retaining a previously published value. */
  readonly ownerCurrent?: () => boolean;
};
export type OverviewProjectionPublication<T> = (
  value: T,
  continuity?: OverviewReadContinuity,
  traceAttempt?: number,
) => void;
/** A chart publication may be kept across an interrupted workout read and
 * enriched by deferred Steps while the same database owner is current. No
 * writer stamp decides it: a write such as a Conversation tool event does not
 * make the shown chart wrong, and real deletions reach At a Glance through its
 * committed-change invalidators. No native lock generation, scene stamp or
 * protection witness takes part in this decision. */
export function bindOverviewReadContinuity<T>(
  input: {
    owner: SqlDatabase;
    ownerIsCurrent: () => boolean;
    protectedChart: boolean;
    publish: OverviewProjectionPublication<T>;
  },
  confirm: () => Promise<boolean>,
) {
  const reprove: OverviewReadContinuity | undefined = input.protectedChart
    ? Object.assign(async () => input.ownerIsCurrent(), {
        ownerCurrent: input.ownerIsCurrent,
      })
    : undefined;
  return {
    confirm,
    publish: (value: T, traceAttempt?: number) => {
      if (traceAttempt !== undefined)
        input.publish(value, reprove, traceAttempt);
      else if (reprove) input.publish(value, reprove);
      else input.publish(value);
    },
  };
}
