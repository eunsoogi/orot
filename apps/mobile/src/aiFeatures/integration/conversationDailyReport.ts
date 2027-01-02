import { dailyReportSectionDisplay } from '../../ragConversation/dailyReportSectionDisplay';
import { dailyReportMemoryTapFor } from '../../ragConversation/conversationDailyReportMemoryJobs';
import type { DailyReportIdentity } from '@orot/domain';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { createDailyReportFeature } from './dailyReportFeature';
import type { ConversationEntryContext } from './conversationIntent';
import type { createDailyReportSourceResolver } from './dailyReportSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { captureEvidenceSources } from './captureEvidenceSources';
import { RetainedSourceInvalidError } from './retainedSourceError';
import type { ConversationRetentionCandidate } from '../../ragConversation/conversationRetention';
import { dailyReportConversationFailure } from './dailyReportConversationFailure';
import { conversationDailyReportText } from './conversationDailyReportText';

/** A report is a normal retained conversation turn, not a second screen or a copied task form. */
export function createConversationDailyReport(input: {
  feature: ReturnType<typeof createDailyReportFeature>;
  sources: ReturnType<typeof createDailyReportSourceResolver>;
  registry: LocalEvidenceReferenceRegistry;
}) {
  return async (
    question: string,
    identity: DailyReportIdentity,
    signal: AbortSignal,
    observer?: RagConversationObserver,
    directUserRequest = false,
    regenerate?: ConversationEntryContext['regenerateDailyReport'],
  ): Promise<RagConversationOutcome> => {
    if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
    const release = input.feature.retain(identity);
    let cancel = () => {};
    try {
      // A new explicit turn may replace a known stale report, never an unseen concurrent revision.
      const prior = await input.feature.lookup(identity);
      if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
      if (prior.status === 'error')
        return { status: 'failure', kind: 'retrieval_failed' };
      // An explicit regenerate tap can revise only the saved head it displayed,
      // also after a record that the head cites was changed or deleted. The writer's expectedRunId guard rechecks this after model work.
      if (
        regenerate &&
        (!directUserRequest ||
          regenerate.identity.key !== identity.key ||
          (prior.status !== 'saved' && prior.status !== 'stale') ||
          (prior.status === 'saved' &&
            prior.context.identity.key !== regenerate.identity.key) ||
          prior.runId !== regenerate.runId ||
          prior.revision !== regenerate.revision)
      )
        return { status: 'failure', kind: 'unavailable' };
      const expectedRunId =
        regenerate?.runId ??
        (prior.status === 'stale' ? prior.runId : undefined);
      const mode =
        expectedRunId !== undefined || prior.status === 'deleted'
          ? { kind: 'revise' as const, expectedRunId: expectedRunId ?? null }
          : { kind: 'reuse_or_generate' as const };
      // Only the positive pair attached to the original tap is eligible; never wait for consent here.
      const tap =
        directUserRequest && prior.status !== 'saved'
          ? dailyReportMemoryTapFor(observer)
          : undefined;
      const remember = tap
        ? observer?.admitDailyReportMemory?.(tap)
        : undefined;
      const operation = input.feature.start(identity, mode, observer, signal);
      if (operation.status !== 'started')
        return { status: 'failure', kind: 'unavailable' };
      cancel = () => operation.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      // Joining can replay an observed receipt synchronously; its owner may cancel in that callback.
      if (signal.aborted) {
        cancel();
        // The departed caller must still consume a later rejection from the shared run.
        operation.result.catch(() => {});
        return { status: 'failure', kind: 'cancelled' };
      }
      const generated = await operation.result;
      if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
      if (generated.status === 'failed')
        return dailyReportConversationFailure(generated.code);
      // The answer is the report as it was saved. A record that changed since
      // it was read does not matter here.
      const saved = await input.feature.lookup(
        identity,
        signal,
        'overview-presentation',
      );
      if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
      if (saved.status === 'error')
        return { status: 'failure', kind: 'retrieval_failed' };
      // Another report of the day replaced this one, or it was deleted.
      if (saved.status !== 'saved' || saved.runId !== generated.runId)
        return { status: 'failure', kind: 'unavailable' };
      const target = { identity, runId: saved.runId, revision: saved.revision };
      const resolved = await input.sources(
        identity,
        saved.runId,
        saved.revision,
        signal,
        'as-saved',
        saved,
      );
      if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
      if (resolved.status !== 'current')
        return {
          status: 'failure',
          kind:
            resolved.status === 'unavailable'
              ? 'retrieval_failed'
              : 'unavailable',
        };
      const answer = conversationDailyReportText(saved);
      // Display-only layout.
      const dailyReportSections = dailyReportSectionDisplay(saved);
      // Capture cited source identities before retention.
      if (observer?.onRetentionCandidate) {
        // A deferred local retry saves the same report. One that was deleted or
        // replaced meanwhile has nothing left to save.
        const prepare = async (
          captureSignal: AbortSignal,
          retry = false,
        ): Promise<ConversationRetentionCandidate> => {
          if (retry) {
            const current = await input.feature.lookup(
              identity,
              captureSignal,
              'overview-presentation',
            );
            if (captureSignal.aborted || current.status === 'error')
              throw new Error('The saved Daily report could not be read.');
            if (
              current.status !== 'saved' ||
              current.runId !== target.runId ||
              current.revision !== target.revision
            )
              throw new RetainedSourceInvalidError(
                'The saved Daily report was replaced or deleted.',
              );
          }
          const captured = captureEvidenceSources(
            resolved.sources,
            input.registry,
          );
          if (captureSignal.aborted)
            throw new Error('Answer capture was cancelled.');
          return {
            question,
            answer,
            dailyReport: target,
            dailyReportSections,
            providerId: saved.context.provider.providerId,
            modelId: saved.context.provider.modelId,
            sources: captured.sources,
            citations: resolved.sources.map(ref =>
              captured.mapping.get(JSON.stringify(ref))!,
            ),
          };
        };
        let candidate: ConversationRetentionCandidate | undefined;
        try {
          candidate = await prepare(signal);
          await observer.onRetentionCandidate(candidate, signal);
          if (
            remember &&
            'startedByCaller' in operation &&
            operation.startedByCaller &&
            generated.status === 'completed' &&
            generated.freshCommit &&
            !signal.aborted
          )
            // Optional local reference: failure must not relabel a committed answer.
            remember(target);
        } catch (error) {
          if (!signal.aborted)
            observer.onRetentionFailure?.(
              candidate || error instanceof RetainedSourceInvalidError
                ? undefined
                : retrySignal => prepare(retrySignal, true),
            );
        }
      }
      if (signal.aborted) return { status: 'failure', kind: 'cancelled' };
      return {
        status: 'answer',
        answer,
        citations: resolved.sources,
        healthSources: true,
        dailyReport: target,
        dailyReportSections,
      };
    } catch {
      return {
        status: 'failure',
        kind: signal.aborted ? 'cancelled' : 'unavailable',
      };
    } finally {
      signal.removeEventListener('abort', cancel);
      release();
    }
  };
}
