import type { SqlDatabase } from '@orot/storage';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type {
  ComparableHealthPattern,
  HealthPatternReadOwner,
  HealthPatternScreenOutcome,
  PreparedHealthPatternQuestion,
} from '../../routes/overview/healthPatternScreenTypes';
import { healthPatternAnswerParagraphs } from '../../routes/overview/healthPatternAnswerParagraphs';
import { presentOwnedHealthPattern } from '../../routes/overview/healthPatternResultPresentation';
import { bindSentRequestProtection } from '../../encounterReview/localEncounterProtection';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import type { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { subscribeHealthPatternPresentationLoss } from './healthPatternPresentationLoss';
import { createLinkedAbortController } from './linkedAbortController';
import type { ProtectedPatternOwner } from './protectedPatternReadSnapshot';
import type { createSelectedHealthPatternService } from './selectedHealthPatternService';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from './selectedPatternQuantityReader';
import {
  selectedHealthPatternTurn,
  sendSelectedHealthPatternChoice,
} from './selectedHealthPatternTurn';
import type { PatternResult } from './selectedHealthPatternTypes';

const cancelled = { status: 'cancelled' } as const;

/** One comparison that the person asked for. It belongs to its conversation, so
 * it goes on behind another screen and behind another app. A stop, a locked
 * device, a deletion and another model, account or permission end it. */
export async function runOwnedHealthPattern(input: {
  readonly native: NonNullable<
    ReturnType<typeof createNativeProtectedDataWitness>
  >;
  readonly database: SqlDatabase;
  readonly service: ReturnType<typeof createSelectedHealthPatternService>;
  readonly store: ConversationSessions;
  /** Opens the sources of the shown result after the run. */
  readonly shownOwner: ProtectedPatternOwner;
  readonly question: PreparedHealthPatternQuestion;
  readonly window: HealthContextWindow;
  readonly operation: Parameters<HealthPatternReadOwner['launch']>[2];
  readonly keep: (
    shown: ComparableHealthPattern,
    result: PatternResult,
  ) => void;
}): Promise<HealthPatternScreenOutcome> {
  const { database, service, operation, question: selected } = input;
  const linked = createLinkedAbortController(operation.signal);
  const { signal } = linked.controller;
  const end = () => linked.controller.abort();
  const confirmProtection = bindSentRequestProtection();
  const current = () =>
    !signal.aborted &&
    operation.isCurrent() &&
    currentCanonicalEvidenceOwner() === database;
  const confirm = async () => {
    if (!current()) return false;
    if ((await confirmProtection?.(current)) === true) return true;
    // A missed lock can surface first here. It ends the run like a seen one.
    end();
    return false;
  };
  let running = true;
  const stops: (() => void)[] = [];
  try {
    stops.push(
      input.native.subscribeToLoss(end),
      subscribeHealthPatternPresentationLoss(end),
    );
    if (
      !supportsSelectedHealthPatternPlan(selected.plan) ||
      !(await confirm()) ||
      !current()
    )
      return cancelled;
    // A display minimum grants no detail, provider or retention authority.
    if (selected.insufficientData) return { status: 'non-comparable' };
    const question = Object.freeze({ ...selected });
    const readSelectedSeries = createSelectedPatternQuantityReader(database, {
      isCurrent: () => (running ? current() : input.shownOwner.isCurrent()),
      protectedDataAvailable: () =>
        running ? confirm() : input.shownOwner.protectedDataAvailable(),
    });
    if (
      !service.prepare({
        question,
        window: input.window,
        isCurrent: current,
        readSelectedSeries,
      })
    )
      return cancelled;
    let presented: ComparableHealthPattern | undefined;
    let settled: HealthPatternScreenOutcome | undefined;
    let retainedAnswer: string | undefined;
    const composer = operation.composerOrigin;
    const turn: Parameters<typeof selectedHealthPatternTurn>[0] = {
      service,
      question,
      isCurrent: current,
      ...(composer && {
        authoredRequest: {
          text: composer.request,
          observer: composer.observer,
        },
      }),
      present(result) {
        presented = presentOwnedHealthPattern(
          selected,
          operation.weeks,
          result,
        );
        if (!presented)
          throw new Error('Pattern presentation was unavailable.');
        retainedAnswer = [
          presented.question,
          ...healthPatternAnswerParagraphs(presented),
        ].join('\n\n');
        return retainedAnswer;
      },
      settled(result) {
        if (!current()) return;
        if (!('references' in result)) {
          settled = result;
        } else if (presented && retainedAnswer) {
          const saved = Object.freeze({ ...presented, retainedAnswer });
          input.keep(saved, result);
          settled = saved;
        }
      },
    };
    if (composer) {
      // This already is the original explicit Send; never initiate another conversation turn.
      await selectedHealthPatternTurn(turn)(
        composer.request,
        [],
        signal,
        composer.observer,
      );
    } else {
      const { store } = input;
      const request = sendSelectedHealthPatternChoice(
        store,
        store.getSnapshot().activeId,
        turn,
        signal,
      );
      if (!request) return { status: 'failed' };
      await request;
    }
    return current() ? (settled ?? { status: 'failed' }) : cancelled;
  } catch {
    return current() ? { status: 'failed' } : cancelled;
  } finally {
    running = false;
    for (const stop of stops) stop();
    linked.dispose();
  }
}
