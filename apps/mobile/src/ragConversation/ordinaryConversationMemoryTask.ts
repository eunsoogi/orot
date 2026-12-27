import {
  isWholeStandingAuthoredNote,
  mixedAuthoredNote,
} from '../memory/authoredNoteMemory';
import { createStandingAuthoredMemoryAdmission } from './standingAuthoredMemoryAdmission';
import { createOrdinaryMemorySidecar } from './ordinaryMemorySidecar';
import { localConversationMemoryScope } from '../memory/authoredRoutineMemory';
import type { LocalConversationMemoryScope } from '../storage/ordinaryConversationMemoryEnrollment';
import type { OrdinaryConversationCompletionIdentity } from '../storage/ordinaryConversationMemoryCompletion';
import type { CapturedOrdinaryConversationMemory } from '../storage/ordinaryConversationMemoryNote';
import type { ConversationRetentionCandidate } from './conversationRetention';
import { writeInFront } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import {
  captureOrdinaryMemoryAdmissions,
  followMemoryOwner,
  type OrdinaryMemoryModel,
} from './ordinaryMemoryNomination';
import {
  canProposeReplyPreferenceSpan,
  validateReplyPreferenceSpan,
  validateAuthoredRoutineSpan,
} from './authoredReplyPreferenceSpan';

export type OrdinaryConversationMemoryPort = {
  capture(
    scope: LocalConversationMemoryScope,
  ): Promise<CapturedOrdinaryConversationMemory | undefined>;
  save(
    capture: CapturedOrdinaryConversationMemory,
    source: OrdinaryConversationCompletionIdentity,
    current: () => boolean,
  ): Promise<boolean>;
};

/** A fresh composer may carry one in-memory proposal, never a resumable grant.
 * The capture starts before any caller await. Only the detached post-presentation
 * path can consume it, with the app/attempt and protected store still required.
 * Leaving or locking the app keeps the proposal here until the person returns. */
export function beginOrdinaryConversationMemoryTask(
  port: OrdinaryConversationMemoryPort,
  question: string,
  signal: AbortSignal,
  execution?: ConversationExecutionAdapter,
) {
  const originalScope = localConversationMemoryScope(question);
  const scopes: LocalConversationMemoryScope[] = originalScope
    ? [originalScope]
    : canProposeReplyPreferenceSpan(question)
      ? ['reply-preferences', 'authored-routine']
      : [];
  const narrowSidecar = scopes.length > 0;
  const mixedNote = narrowSidecar && mixedAuthoredNote(question);
  if (
    mixedNote ||
    (!narrowSidecar && isWholeStandingAuthoredNote(question, question))
  )
    scopes.push('authored-note');
  if (signal.aborted || scopes.length === 0) return;
  const admissions = captureOrdinaryMemoryAdmissions(port, scopes);
  let mixedAdmitted = false;
  let active = true;
  let issued = false;
  let finishing = false;
  let source: OrdinaryConversationCompletionIdentity | undefined;
  let terminalAdmitted = false;
  let proposed = false;
  let selectedScope = originalScope;
  let toolMode = false;
  let nominated:
    { scope: LocalConversationMemoryScope; statement: string } | undefined;
  let sameModel: (() => boolean) | undefined;
  let unwatch: (() => void) | undefined;
  const ended = new AbortController();
  const discard = (): undefined => {
    unwatch?.();
    unwatch = undefined;
    ended.abort();
    active = false;
    source = undefined;
    proposed = false;
    nominated = undefined;
    return undefined;
  };
  const current = () => active && !signal.aborted;
  const ownModel = (sameOwner: () => boolean) => {
    sameModel = sameOwner;
  };
  const ready = () => narrowSidecar && current() && !!source && !toolMode;
  return {
    async hasStandingAuthoredNote(allowMixedLocalNote = false) {
      if (mixedNote && !(mixedAdmitted = allowMixedLocalNote)) return false;
      const receipt = await admissions.get('authored-note');
      return (
        current() && receipt?.scope === 'authored-note' && receipt.isCurrent()
      );
    },
    authorizeStandingAuthoredMemory: createStandingAuthoredMemoryAdmission({
      question,
      eligible: () =>
        Boolean(source) &&
        current() &&
        !terminalAdmitted &&
        !nominated &&
        !issued,
      current,
      lookup: scope =>
        scope === 'authored-note' && mixedNote && !mixedAdmitted
          ? undefined
          : admissions.get(scope),
      claim: () => {
        terminalAdmitted = true;
      },
    }),
    ownModel,
    bindSidecar(runId: string, owner: OrdinaryMemoryModel) {
      if (!ready()) return;
      toolMode = true;
      sameModel ??= owner.current;
      let followed: ReturnType<typeof followMemoryOwner>;
      try {
        followed = followMemoryOwner(owner, sameModel, execution, discard);
        unwatch = followed.unwatch;
      } catch {
        return discard();
      }
      if (!active) return discard();
      return createOrdinaryMemorySidecar({
        question,
        runId,
        originalScope,
        async stage(witness, toolSignal) {
          const receipt = await admissions.get(witness.scope);
          if (!receipt || !current() || !(await followed.mayKeep(toolSignal)))
            return false;
          if (
            !current() ||
            nominated ||
            issued ||
            terminalAdmitted ||
            !receipt.isCurrent() ||
            (receipt.scope ?? 'reply-preferences') !== witness.scope
          )
            return false;
          nominated = witness;
          return true;
        },
      });
    },
    discard,
    sidecarReady: ready,
    hasPendingProposal: () => current() && source !== undefined && proposed,
    attach(identity: OrdinaryConversationCompletionIdentity) {
      if (!current() || source || identity.question !== question) return;
      source = identity;
    },
    propose(candidate: ConversationRetentionCandidate) {
      // Accept only the first retained result; retry, partial and alternate
      // typed responses cannot overwrite this live composer witness.
      if (!current() || !source || issued || terminalAdmitted) return;
      issued = true;
      // The bridge proposes mixed text only from an owned composer response.
      // Carry its existing possibilities mode through to the unchanged SQL gate.
      const mixed = originalScope === undefined;
      const preference =
        mixed &&
        validateReplyPreferenceSpan(question, candidate.replyPreferenceSpan);
      const routine =
        mixed &&
        validateAuthoredRoutineSpan(question, candidate.authoredRoutineSpan);
      const selected = Boolean(preference) !== Boolean(routine);
      if (toolMode) selectedScope = nominated?.scope;
      else if (selected)
        selectedScope = preference ? 'reply-preferences' : 'authored-routine';
      proposed =
        (toolMode
          ? Boolean(nominated)
          : (originalScope !== undefined &&
              candidate.proactiveMemory === true) ||
            Boolean(selected)) &&
        candidate.question === question &&
        candidate.status !== 'partial' &&
        !candidate.submittedInput &&
        (candidate.entryIntent === undefined ||
          candidate.entryIntent === 'possibilities') &&
        !candidate.dailyReport &&
        !candidate.healthSummary &&
        !candidate.visitQuestions &&
        !candidate.treatmentContext;
      // The session already proved this was a fresh composer request. Carry
      // the app-owned mode from its retained result to the protected matcher;
      // neither the typed shortcut phrase nor generated report text can save.
      if (proposed && candidate.entryIntent === 'possibilities')
        source = { ...source, entryIntent: candidate.entryIntent };
      if (proposed && toolMode && originalScope === undefined && nominated)
        source =
          nominated.scope === 'reply-preferences'
            ? { ...source, replyPreferenceSpan: nominated.statement }
            : { ...source, authoredRoutineSpan: nominated.statement };
      if (proposed && !toolMode && selected)
        source = preference
          ? { ...source, replyPreferenceSpan: preference }
          : { ...source, authoredRoutineSpan: routine || undefined };
    },
    async finish(
      ownerCurrent: () => boolean,
      admitSettlement: () => boolean | Promise<boolean> = () => true,
    ) {
      if (finishing) return false;
      finishing = true;
      const exact = source;
      source = undefined;
      if (!exact || !proposed || !current() || !ownerCurrent()) {
        discard();
        return false;
      }
      proposed = false;
      try {
        if (!selectedScope) return false;
        const receipt = await admissions.get(selectedScope);
        const allowed = () =>
          receipt?.isCurrent() === true &&
          current() &&
          ownerCurrent() &&
          sameModel?.() !== false;
        if (
          !receipt ||
          (receipt.scope ?? 'reply-preferences') !== selectedScope ||
          !allowed() ||
          !(await admitSettlement())
        )
          return false;
        signal.addEventListener('abort', discard, { once: true });
        return await writeInFront({
          execution,
          signal: ended.signal,
          current: allowed,
          write: fence => port.save(receipt, exact, fence),
        });
      } catch {
        // The validated reply already exists. Optional local storage failures
        // cannot become answer failures or queue a provider/background retry.
        return false;
      } finally {
        signal.removeEventListener('abort', discard);
        discard();
      }
    },
  };
}
