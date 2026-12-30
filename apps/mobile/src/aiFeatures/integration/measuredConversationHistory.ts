import {
  MIN_VERBATIM_TAIL_TURNS,
  nativeTokenMeter,
  type ConversationContextTurn,
} from '@orot/agent-runtime';
import { declaredHistoryShare } from './onDeviceNativeHistory';
import { ConversationHistoryFailure } from './conversationHistoryFailure';
import {
  projectPromptTurns,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import { remoteConversationDialogue } from './remoteConversationDialogue';
import type { EligiblePromptTurn } from '../../storage/conversationPromptTurns';

type DialogueInput = Parameters<typeof remoteConversationDialogue>[0];
type Selected = Parameters<typeof remoteConversationDialogue>[2];
type Execution = Parameters<typeof remoteConversationDialogue>[3];
type Owner = Parameters<typeof remoteConversationDialogue>[4];

export type MeasuredHistoryOwner = {
  current(): FreshConversationHistory;
  /** False when a summary would bring history back into the share the adapter
   * declared for it; undefined when none is declared or none could. */
  withinTurnRoom(): Promise<boolean | undefined>;
  minimum(): Promise<FreshConversationHistory | undefined>;
  prepare(
    room: number,
    fits: (history: FreshConversationHistory) => Promise<boolean>,
    allowOmitted?: true,
  ): Promise<
    | {
        history: FreshConversationHistory;
        accept(): Promise<void>;
      }
    | undefined
  >;
};

/** Bind dynamic compaction to the originally admitted dialogue and route. The
 * minimum is used for measuring only; the original latest four raw turns
 * remain verbatim and a later append cannot become a source for this answer. */
export function createMeasuredConversationHistoryOwner(input: {
  request: DialogueInput;
  selected: Selected;
  execution: Execution;
  owner: Owner;
  window: number;
  /** What the block with earlier sessions takes from the history share. */
  reserved?: number;
  current(): FreshConversationHistory;
  accept(history: FreshConversationHistory): void;
}): MeasuredHistoryOwner {
  const { request, selected, execution, owner, window } = input;
  const share = declaredHistoryShare(
    execution.provider,
    selected.option ?? {},
    window,
    input.reserved ?? 0,
  );
  let floor:
    | {
        history: FreshConversationHistory;
        original: FreshConversationHistory;
        rows: readonly EligiblePromptTurn[];
      }
    | undefined;
  function project(
    original: FreshConversationHistory,
    rows: readonly EligiblePromptTurn[],
    summary?: string,
  ): FreshConversationHistory {
    const omitted =
      summary === undefined &&
      rows.length < (original.historicalDialogueParents?.length ?? 0);
    return {
      ...original,
      ...projectPromptTurns(request, rows),
      priorDialogueSummary: summary,
      historicalDialogueParents:
        summary !== undefined
          ? original.historicalDialogueParents
          : rows.map(({ id, createdAt }) => ({ id, createdAt })),
      remoteDialogue: original.remoteDialogue,
      // Measuring only the original admitted rows cannot restore an earlier omission.
      omitted:
        omitted ||
        original.omitted ||
        original.excludedQuestions.length > 0 ||
        original.closedTurnsOmitted === true,
      noticeOmitted:
        omitted ||
        (original.noticeOmitted ??
          original.noticedExclusions ??
          original.excludedQuestions.length > 0),
    };
  }
  const current = async (history: FreshConversationHistory) =>
    input.current() === history &&
    !request.signal.aborted &&
    owner.isCurrent() &&
    (await history.dialogueOwnerIsCurrent?.()) === true;
  return {
    current: input.current,
    async withinTurnRoom() {
      if (!share) return undefined;
      const { priorTurns, priorDialogueSummary: summary } = input.current();
      const turns = priorTurns as readonly ConversationContextTurn[];
      if (turns.length <= MIN_VERBATIM_TAIL_TURNS) return true;
      if (await share.fits({ summary, turns })) return true;
      return (await share.summaryTokens(turns)) === undefined
        ? undefined
        : false;
    },
    async minimum() {
      floor = undefined;
      const original = input.current();
      const parents = original.historicalDialogueParents;
      if (
        !request.session ||
        !parents ||
        !original.remoteDialogue ||
        original.priorTurns.length <= MIN_VERBATIM_TAIL_TURNS
      )
        return;
      if (!(await current(original)))
        throw new ConversationHistoryFailure('history_sources_stale');
      const storage = await request.data.openConversationArtifactStorage?.();
      const sessionRows = await storage?.readEligiblePromptSession(
        request.session.id,
        request.session.version,
        request.signal,
      );
      if (!(await current(original)))
        throw new ConversationHistoryFailure('history_sources_stale');
      // The canonical prefix summary may cover only the admitted ordered
      // beginning of this protected session, never unrelated older rows.
      if (
        !sessionRows ||
        !parents.every(
          (parent, i) =>
            parent.id === sessionRows[i]?.id &&
            parent.createdAt === sessionRows[i]?.createdAt,
        )
      )
        return;
      const rows = sessionRows.slice(0, parents.length);
      const tail = rows.slice(-MIN_VERBATIM_TAIL_TURNS);
      // Count the shipping summary framing itself before any summary call. An empty
      // summary is a measurement-only field, never selected or dispatched.
      floor = { original, rows, history: project(original, tail, '') };
      return floor.history;
    },
    async prepare(room, fits, allowOmitted) {
      const plan = floor;
      if (!plan) return;
      const { original, rows } = plan;
      const proof = original.remoteDialogue;
      if (!proof) return;
      if (!(await current(original)))
        throw new ConversationHistoryFailure('history_sources_stale');
      const shared = await share?.summaryTokens(rows);
      const summaryRoom = Math.min(room, shared ?? room);
      const byId = new Map(rows.map(row => [row.id, row]));
      const candidate = await remoteConversationDialogue(
        request,
        original,
        selected,
        execution,
        owner,
        0,
        {
          measured: {
            budget: room,
            window,
            summaryRoom,
            nativeCount: Boolean(nativeTokenMeter(execution.provider)),
          },
          pinned: {
            generation: proof.generation,
            parents: rows,
          },
          async fits(history) {
            const raw = history.turns.map(turn => byId.get(turn.id));
            if (raw.some(row => !row)) return false;
            if (shared !== undefined && !(await share!.fits(history)))
              return false;
            return fits(
              project(original, raw as EligiblePromptTurn[], history.summary),
            );
          },
        },
      );
      const sameParents =
        candidate.historicalDialogueParents?.length === rows.length &&
        candidate.historicalDialogueParents.every(
          (parent, i) =>
            parent.id === rows[i]?.id &&
            parent.createdAt === rows[i]?.createdAt,
        );
      // A genuinely attempted, unavailable summary may use today's checked
      // verbatim-tail notice only before any read. The post-read size-final
      // must keep the entire admitted history and evidence instead.
      const tailParents = candidate.historicalDialogueParents;
      const suffix =
        tailParents && rows.slice(rows.length - tailParents.length);
      const admissibleFallback =
        allowOmitted &&
        candidate.measuredSummaryEvidence &&
        candidate.omitted &&
        !candidate.priorDialogueSummary &&
        tailParents &&
        tailParents.length >= MIN_VERBATIM_TAIL_TURNS &&
        tailParents.every(
          (parent, i) =>
            parent.id === suffix?.[i]?.id &&
            parent.createdAt === suffix[i]?.createdAt,
        ) &&
        (await current(original)) &&
        (await fits(candidate));
      if (
        (!candidate.priorDialogueSummary || !sameParents) &&
        !admissibleFallback
      ) {
        if (!(await current(original)))
          throw new ConversationHistoryFailure('history_sources_stale');
        return;
      }
      if (
        input.current() !== original ||
        request.signal.aborted ||
        !(await candidate.dialogueOwnerIsCurrent?.())
      )
        throw new ConversationHistoryFailure('history_sources_stale');
      const history = { ...candidate, sessionContext: original.sessionContext };
      return {
        history,
        async accept() {
          if (
            input.current() !== original ||
            request.signal.aborted ||
            !(await history.dialogueOwnerIsCurrent?.())
          )
            throw new ConversationHistoryFailure('history_sources_stale');
          input.accept(history);
        },
      };
    },
  };
}
