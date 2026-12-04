import { NativeModules } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { independentReadMutation } from './protectedReadEpoch';
import { waitForOverviewNativeScene } from '../navigation/overviewNativeSceneAdmission';
import { bindOverviewForegroundStamp } from './overviewForegroundContinuityStamp';

export type OverviewReadContinuity = (() => Promise<boolean>) & {
  afterForeground?: (
    current: () => boolean,
    signal: AbortSignal,
  ) => Promise<boolean>;
};
export type OverviewProjectionPublication<T> = (
  value: T,
  continuity?: OverviewReadContinuity,
  traceAttempt?: number,
) => void;
const generation = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** Uses the app delegate's sticky native lock generation and the exact existing
 * guarded writer. No fallback Boolean or new storage open can grant continuity. */
export function overviewReadContinuity(
  writer: SqlDatabase,
  writerCurrent: () => boolean,
) {
  const bridge = NativeModules.ConversationExecutionModule as
    { encounterProtectedDataGeneration?: () => Promise<unknown> } | undefined;
  if (typeof bridge?.encounterProtectedDataGeneration !== 'function') return;
  const read = bridge.encounterProtectedDataGeneration.bind(bridge);
  return async (): Promise<OverviewReadContinuity | undefined> => {
    const mutation = independentReadMutation(writer);
    try {
      const sample = await read();
      if (
        mutation === undefined ||
        typeof sample !== 'string' ||
        !generation.test(sample)
      )
        return;
      const current = () =>
        writerCurrent() &&
        NativeModules.ConversationExecutionModule === bridge &&
        independentReadMutation(writer) === mutation;
      if (!current()) return;
      return async () => {
        if (!current()) return false;
        try {
          return (await read()) === sample && current();
        } catch {
          return false;
        }
      };
    } catch {
      return;
    }
  };
}

/** Only protected chart callers get a witness; ordinary publications retain
 * their established authorization path when the optional native ABI is absent. */
export function bindOverviewReadContinuity<T>(
  input: {
    owner: SqlDatabase;
    ownerIsCurrent: () => boolean;
    protectedChart: boolean;
    publish: OverviewProjectionPublication<T>;
  },
  confirm: () => Promise<boolean>,
) {
  const native = NativeModules.ConversationExecutionModule;
  const writerStamp = input.protectedChart
    ? independentReadMutation(input.owner)
    : undefined;
  const stamped = input.protectedChart
    ? bindOverviewForegroundStamp(
        native,
        () =>
          writerStamp !== undefined &&
          input.ownerIsCurrent() &&
          NativeModules.ConversationExecutionModule === native &&
          independentReadMutation(input.owner) === writerStamp,
        waitForOverviewNativeScene,
      )
    : undefined;
  const acquire =
    input.protectedChart && !stamped
      ? overviewReadContinuity(input.owner, input.ownerIsCurrent)
      : undefined;
  let continuity: OverviewReadContinuity | undefined;
  // Start the optional sample before the chart SQL. A delayed or missing
  // native result must not gate the stock final protection check or its paint.
  // The receipt is compared again on foreground before any workout restart.
  acquire?.().then(proof => {
    continuity = proof;
  });
  // Hand the same publication its late receipt instead of losing a sample
  // just because the first frame settled sooner. Pending never grants reuse.
  const reprove =
    stamped ??
    (acquire ? async () => (await continuity?.()) === true : undefined);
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
