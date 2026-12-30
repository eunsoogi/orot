import { classifyDay, dayConsent, dayModel } from './classifyDayPhotos';
import {
  dayProblems,
  inlineOutcomeForScan,
  consentMissingInline,
  type DayErrorReason,
  type DayScanInfo,
} from './dayClassificationState';
import { runOnce, type InterruptibleRun } from './interruptibleRun';
import { filterDay, scanDay } from './dayPhotoLibrary';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { mealPhotoNative } from './mealPhotoNative';

/**
 * The steps between the press and the found food photos. Each one runs through
 * `run`, so a background or lock repeats only the step it broke.
 */
export async function runDayPhotoBatches(input: {
  readonly day: string;
  readonly model: SupportedPhotoInput;
  readonly info: DayScanInfo;
  readonly again: boolean;
  readonly signal: AbortSignal;
  readonly active: () => boolean;
  readonly onTotal: (total: number) => void;
  readonly onCount: (count: number) => void;
  readonly run?: InterruptibleRun;
}) {
  const run = input.run ?? runOnce;
  const { fresh, skipped } = await run(() =>
    filterDay(input.info.fresh, input.again),
  );
  if (input.signal.aborted || !input.active())
    return { status: 'aborted' as const };
  if (!fresh.length)
    return {
      status: 'emptyAfterFilter' as const,
      skipped: input.info.skipped + skipped,
      failed: input.info.failed,
    };
  input.onTotal(fresh.length);
  // Coalesce concurrent per-wave Photos access checks while re-checking each wave.
  let pending: Promise<{ access: string; ids?: string[] }> | null = null;
  const readAllowed = () =>
    (pending ??= mealPhotoNative()
      .dayPhotos(input.day)
      .finally(() => (pending = null)));
  const outcome = await classifyDay(
    fresh,
    input.model,
    input.signal,
    input.onCount,
    dayModel,
    dayConsent(),
    async batch => {
      const allowed = await readAllowed();
      const ids = new Set(allowed.ids ?? []);
      return (
        input.active() &&
        (allowed.access === 'full' || allowed.access === 'limited') &&
        batch.every(p => ids.has(p.assetLocalId))
      );
    },
    undefined,
    run,
  );
  const reason =
    outcome.reason === 'complete' && input.info.failed > 0
      ? 'scanError'
      : outcome.reason;
  // Only admitted photos with a real judgment count as checked. Failed preview
  // copies never entered a batch; registered and filtered photos are not missed.
  const unchecked = fresh.length - outcome.results.size + input.info.failed;
  return {
    status: 'done' as const,
    outcome: { ...outcome, reason },
    unchecked,
  };
}

/**
 * Resolves the classification model, scans the requested day's library photos,
 * and checks the transfer consent given in the model settings. Returns either an
 * inline stop outcome or the ready-to-send model and scan.
 */
export async function prepareDayClassification(input: {
  readonly day: string;
  readonly isToday: boolean;
  readonly again: boolean;
  readonly extend: boolean;
  readonly signal: AbortSignal;
  readonly run?: InterruptibleRun;
}) {
  const run = input.run ?? runOnce;
  if (input.extend) await mealPhotoNative().extendDayAccess();
  const model = await run(dayModel, found => found.status === 'supported');
  if (input.signal.aborted) return { status: 'aborted' as const };
  if (model.status !== 'supported') {
    return {
      status: 'stop' as const,
      stop: {
        kind: 'model' as const,
        message: dayProblems[model.status] ?? dayProblems.unavailable!,
        reason: model.status as DayErrorReason,
      },
    };
  }
  const info = await scanDay(
    input.day,
    input.again,
    input.signal,
    undefined,
    run,
  );
  if (input.signal.aborted) return { status: 'aborted' as const };
  const stop = inlineOutcomeForScan(info, input.isToday);
  if (stop) return { status: 'stop' as const, model, info, stop };
  const consented = await run(() => dayConsent().has(model), Boolean);
  if (input.signal.aborted) return { status: 'aborted' as const };
  if (!consented)
    return { status: 'stop' as const, model, info, stop: consentMissingInline };
  return { status: 'ready' as const, model, info };
}
