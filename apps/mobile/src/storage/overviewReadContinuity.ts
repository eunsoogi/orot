import type { SqlDatabase } from '@orot/storage';
import { independentReadMutation } from './protectedReadEpoch';

export type OverviewReadContinuity = () => Promise<boolean>;
export type OverviewProjectionPublication<T> = (
  value: T,
  continuity?: OverviewReadContinuity,
  traceAttempt?: number,
) => void;
/** A chart publication may be kept across an interrupted workout read only
 * while the same writer owner has made no write. No native lock generation,
 * scene stamp or protection witness takes part in this decision. */
export function bindOverviewReadContinuity<T>(
  input: {
    owner: SqlDatabase;
    ownerIsCurrent: () => boolean;
    protectedChart: boolean;
    publish: OverviewProjectionPublication<T>;
  },
  confirm: () => Promise<boolean>,
) {
  const writerStamp = input.protectedChart
    ? independentReadMutation(input.owner)
    : undefined;
  const reprove: OverviewReadContinuity | undefined =
    writerStamp === undefined
      ? undefined
      : async () =>
          input.ownerIsCurrent() &&
          independentReadMutation(input.owner) === writerStamp;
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
