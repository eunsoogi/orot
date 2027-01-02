import { isSendablePhotoJPEG } from '../aiFeatures/integration/conversationModelPhotoInput';
import {
  captureMealMenuConsentValidity,
  dayPhotoScope,
  localMealMenuRecognitionConsent,
} from './mealMenuRecognitionConsent';
import { runOnce, type InterruptibleRun } from './interruptibleRun';
import type { SupportedPhotoInput } from './mealMenuRecognitionGate';
import { sendUntilAborted } from './mealMenuRecognitionSend';
import type { DayPhoto } from './mealPhotoNative';
import {
  classificationPrompt,
  dayPhotoFormat,
  decisions,
  type Verdict,
} from './dayPhotoReply';
import { isCalendarDecisionsProvider } from '../providers/calendarDecisions/calendarDecisionsIdentity';
import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';
import { resolveDietClassificationPhoto } from './dietClassificationModel';

// The photo adapter is shared, but the selected destination and grant are independent.
export async function dayModel() {
  return resolveDietClassificationPhoto();
}
export const dayConsent = () => localMealMenuRecognitionConsent(dayPhotoScope);
export type Verdicts = Map<string, Verdict>;

export const DAY_CLASSIFICATION_BATCH_SIZE = 3;
export const DAY_CLASSIFICATION_CONCURRENCY = 4;

// A failed batch is not retried, except when a background or lock broke it (`run`).
// Keep only results that actually arrived,
// preserving deterministic input order while dispatching batches with bounded concurrency.
export async function classifyDay(
  photos: DayPhoto[],
  target: SupportedPhotoInput,
  signal: AbortSignal,
  progress: (n: number) => void,
  resolve = dayModel,
  consent = dayConsent(),
  stillAllowed?: (batch: DayPhoto[]) => Promise<boolean>,
  concurrency = DAY_CLASSIFICATION_CONCURRENCY,
  run: InterruptibleRun = runOnce,
) {
  const valid = captureMealMenuConsentValidity(target);
  if (signal.aborted || !valid()) {
    return { results: new Map<string, Verdict>(), reason: 'cancelled' };
  }
  const batches: DayPhoto[][] = [];
  for (let i = 0; i < photos.length; i += DAY_CLASSIFICATION_BATCH_SIZE) {
    batches.push(photos.slice(i, i + DAY_CLASSIFICATION_BATCH_SIZE));
  }
  if (!batches.length) {
    return { results: new Map<string, Verdict>(), reason: 'complete' };
  }
  const runAbort = new AbortController();
  const onAbort = () => runAbort.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const current = () => !signal.aborted && !runAbort.signal.aborted && valid();
  const batchVerdicts: Array<Verdict[] | undefined> = Array(
    batches.length,
  ).fill(undefined);
  const batchProblems = new Map<number, 'invalidResponse' | 'refused'>();
  let nextBatchIndex = 0;
  let completedCount = 0;
  let stopReason: string | null = null;
  const halt = (reason: string) => {
    if (!stopReason || (reason === 'cancelled' && stopReason !== 'cancelled')) {
      stopReason = reason;
    }
    if (!runAbort.signal.aborted) runAbort.abort();
  };
  /** One send with its checks. `null` means the run ended while it was checking. */
  const attempt = async (batch: DayPhoto[], interrupted: () => boolean) => {
    if (stillAllowed && !(await stillAllowed(batch)))
      return { halt: 'accessChanged' };
    if (!current()) return null;
    const input = await resolve();
    if (!current()) return null;
    const allowed =
      input.status === 'supported' &&
      input.providerId === target.providerId &&
      input.modelId === target.modelId &&
      input.recipient === target.recipient &&
      input.destination === target.destination &&
      input.structuredOutput === target.structuredOutput &&
      batch.every(item => isSendablePhotoJPEG(item.jpeg)) &&
      (await consent.has(input));
    if (!current()) return null;
    if (!allowed) return { halt: 'unavailable' };
    // Photos are not sent while the app is away. `run` repeats the checks after the return.
    if (interrupted()) return { halt: 'cancelled' };
    return sendUntilAborted(
      () =>
        input.send({
          jpegBase64s: batch.map(item => item.jpeg),
          prompt: classificationPrompt(batch.length),
          ...(target.structuredOutput
            ? { responseFormat: dayPhotoFormat(batch.length) }
            : {}),
          signal: runAbort.signal,
          isCurrent: current,
        }),
      runAbort.signal,
    );
  };
  const runWorker = async () => {
    while (true) {
      if (!current()) {
        if (signal.aborted || !valid()) halt('cancelled');
        return;
      }
      const batchIndex = nextBatchIndex++;
      if (batchIndex >= batches.length) return;
      const batch = batches[batchIndex]!;
      const reply = await run(
        interrupted => attempt(batch, interrupted),
        // Repeating passes every access, model and consent check again.
        answer =>
          !current() ||
          (answer !== null &&
            'status' in answer &&
            (answer.status === 'text' ||
              (answer.status === 'failed' && answer.reason === 'refused'))),
      );
      if (signal.aborted || !valid()) {
        halt('cancelled');
        return;
      }
      if (!reply) return;
      if ('halt' in reply) {
        halt(reply.halt);
        return;
      }
      if (reply.status === 'cancelled') {
        if (!stopReason) halt('cancelled');
        return;
      }
      if (reply.status === 'failed' && reply.reason !== 'refused') {
        halt(reply.reason);
        return;
      }
      if (!current()) return;
      if (reply.status === 'text') {
        const labels = decisions(reply.text, batch.length);
        if (labels) batchVerdicts[batchIndex] = labels;
        else batchProblems.set(batchIndex, 'invalidResponse');
      } else {
        batchProblems.set(batchIndex, 'refused');
      }
      completedCount += batch.length;
      progress(completedCount);
    }
  };
  // Match the native Diet lane and keep one shared Decisions slot available to Calendar.
  const maxWorkers = Math.max(1, Math.trunc(concurrency) || 1);
  const transportLimit =
    isCalendarDecisionsProvider(target.providerId) ||
    isCatalogDecisionsModel(target.providerId, target.modelId)
      ? 3
      : maxWorkers;
  const workerCount = Math.min(maxWorkers, transportLimit, batches.length);
  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } catch {
    halt('unavailable');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  const results: Verdicts = new Map();
  batches.forEach((batch, batchIndex) => {
    const labels = batchVerdicts[batchIndex];
    if (!labels) return;
    batch.forEach((photo, index) => {
      results.set(photo.assetLocalId, labels[index]!);
    });
  });
  const firstProblem = batches
    .map((_, index) => batchProblems.get(index))
    .find(problem => problem !== undefined);
  const reason =
    signal.aborted || !valid()
      ? 'cancelled'
      : (stopReason ?? firstProblem ?? 'complete');
  return { results, reason };
}
