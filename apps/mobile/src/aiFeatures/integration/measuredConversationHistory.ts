import { MIN_VERBATIM_TAIL_TURNS, nativeTokenMeter } from '@orot/agent-runtime';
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
  current(): FreshConversationHistory;
  accept(history: FreshConversationHistory): void;
}): MeasuredHistoryOwner {
  const { request, selected, execution, owner, window } = input;
  let floor:
    | {
        history: FreshConversationHistory;
        original: FreshConversationHistory;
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
  return {
    current: input.current,
    async minimum() {
      floor = undefined;
      const original = input.current();
      const admitted = original.admittedDialogue;
      if (
        !request.session ||
        !admitted ||
        original.priorTurns.length <= MIN_VERBATIM_TAIL_TURNS ||
        // A summary may cover only an unbroken beginning of this session,
        // never skip the older rows that were left out.
        admitted.cut
      )
        return;
      const tail = admitted.turns.slice(-MIN_VERBATIM_TAIL_TURNS);
      // Count the shipping summary framing itself before any summary call. An empty
      // summary is a measurement-only field, never selected or dispatched.
      floor = { original, history: project(original, tail, '') };
      return floor.history;
    },
    async prepare(room, fits, allowOmitted) {
      const plan = floor;
      if (!plan) return;
      const { original } = plan;
      const admitted = original.admittedDialogue!;
      const rows = original.historicalDialogueParents ?? [];
      const byId = new Map(admitted.turns.map(row => [row.id, row]));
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
            summaryRoom: room,
            nativeCount: Boolean(nativeTokenMeter(execution.provider)),
          },
          admitted,
          async fits(history) {
            const raw = history.turns.map(turn => byId.get(turn.id));
            if (raw.some(row => !row)) return false;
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
        (await fits(candidate));
      if (
        (!candidate.priorDialogueSummary || !sameParents) &&
        !admissibleFallback
      )
        return;
      const history = { ...candidate, sessionContext: original.sessionContext };
      return {
        history,
        async accept() {
          if (input.current() === original) input.accept(history);
        },
      };
    },
  };
}
