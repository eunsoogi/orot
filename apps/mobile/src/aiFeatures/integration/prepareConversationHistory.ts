import { createMeasuredConversationHistoryOwner } from './measuredConversationHistory';
import {
  loadFreshConversationDialogue,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import { discoveryPromptStorage } from './conversationParentReadOwner';
import { remoteDialogueOwner } from './remoteDialogueGuard';
import {
  sessionBlockCost,
  sessionBlockReader,
} from '../../carriedSummary/sessionBlock';
import { conversationHistoryFits } from './conversationHistoryFits';
import { remoteConversationDialogue } from './remoteConversationDialogue';
import { loadConversationHistory } from './conversationHistorySources';
import { conversationInputsAreCurrent } from './conversationEntryTargets';
import { ConversationHistoryFailure } from './conversationHistoryFailure';
import { createResearchInputTracker } from './researchInputTracker';
import type { ConversationEntryContext } from './conversationIntent';
import { explicitConversationLiteratureRoute } from './explicitConversationLiteratureRoute';
import { optionalPossibilityLiteratureRequest } from '../../ragConversation/literatureIntent';

/** Keep validated history lineage and its current-source fence together while the
 * opening response is pending. On recovery, close its speculative gate and let only
 * the guarded task proceed. History is never sent to that preview. */
export async function prepareConversationHistory(
  input: Parameters<typeof loadFreshConversationDialogue>[0],
  report: Parameters<typeof conversationInputsAreCurrent>[3],
  route?: {
    entry?: ConversationEntryContext;
    hasPhoto: boolean;
    question?: string;
  },
  selected?: Parameters<typeof remoteDialogueOwner>[0],
) {
  // A target-specific request must not substitute another report, visit or photo.
  // A consumed daily-report task can leave reportRequest metadata on the next
  // ordinary entry; only its typed intent or an actual selected report pins it.
  // The canonical positive literature route can also specialize ordinary text.
  const recoverImplicitHistory =
    !!route &&
    !route.hasPhoto &&
    !report &&
    (!route.entry || route.entry.intent === 'conversation') &&
    !route.entry?.appointmentId &&
    !route.entry?.dailyReport &&
    !(
      route.question &&
      explicitConversationLiteratureRoute(route.question, route.entry?.intent)
    );
  // Bind one protected reader, including for an older discovery adapter. A
  // retry must not adopt a replacement database while a preview is pending.
  const owner =
    input.session && recoverImplicitHistory && selected
      ? await remoteDialogueOwner(selected)
      : undefined;
  const openStorage = input.data.openConversationArtifactStorage;
  let storage = input.session && openStorage ? await openStorage() : undefined;
  if (
    owner &&
    !storage?.readProtectedPromptHistory &&
    input.data.conversationArtifactDiscovery
  )
    storage =
      discoveryPromptStorage(
        await input.data.conversationArtifactDiscovery(input.registry),
      ) ?? storage;
  const bound = storage;
  const boundInput = bound
    ? {
        ...input,
        data: {
          ...input.data,
          openConversationArtifactStorage: async () => bound,
        },
      }
    : input;
  const readProtectedDialogue = () =>
    loadFreshConversationDialogue(
      boundInput,
      recoverImplicitHistory,
      // A route with an owner applies its budget in the context workflow.
      !owner && selected ? conversationHistoryFits(selected) : undefined,
    );
  let history: FreshConversationHistory =
    (await readProtectedDialogue()) ??
    (await loadConversationHistory({ ...boundInput, recoverImplicitHistory }));
  async function recoverImplicitOnce() {
    if (
      !recoverImplicitHistory ||
      !history.historicalDialogueParents?.length ||
      !history.dialogueOwnerIsCurrent ||
      history.recoveredOwnerIsCurrent ||
      (await history.dialogueOwnerIsCurrent())
    )
      return false;
    // Retire the first batch completely. Only a fresh read from this exact
    // protected reader may omit obsolete parents for the same active session.
    const renewed = await readProtectedDialogue();
    const current = renewed?.dialogueOwnerIsCurrent;
    if (!renewed || !current || !(await current()) || input.signal.aborted)
      throw new ConversationHistoryFailure(
        input.signal.aborted ? 'history_cancelled' : 'history_sources_stale',
      );
    history = { ...renewed, recoveredOwnerIsCurrent: current };
    return true;
  }
  await recoverImplicitOnce();
  const researchInputs = createResearchInputTracker(
    input.registry,
    input.data,
    input.session?.id,
  );
  const prepare = () => {
    const currentHistory = history;
    const recoveredOwner = currentHistory.recoveredOwnerIsCurrent;
    const dialogueOwner = currentHistory.dialogueOwnerIsCurrent;
    const sourcesAreCurrent = conversationInputsAreCurrent(
      input.registry,
      currentHistory.references,
      input.signal,
      report,
    );
    return {
      history: currentHistory,
      guardHistory: !!(
        currentHistory.references.length ||
        recoveredOwner ||
        dialogueOwner ||
        report
      ),
      historyIsCurrent: async () =>
        (await sourcesAreCurrent()) &&
        ((await recoveredOwner?.()) ?? true) &&
        (dialogueOwner === recoveredOwner ||
          ((await dialogueOwner?.()) ?? true)),
      researchInputs,
      externalResearchScope: {
        owner: recoveredOwner,
        optionalReportLiterature:
          !route?.hasPhoto &&
          route?.entry?.entryKey !== 'restored' &&
          optionalPossibilityLiteratureRequest(
            route?.question,
            route?.entry?.intent,
            route?.entry?.typedPossibilityReport === true,
          ),
      },
    };
  };
  return {
    ...prepare(),
    // Bind the summary only after the history admission and only to the
    // actual responder's provider, execution identity and consent port.
    async forExecution(
      execution: Parameters<typeof remoteConversationDialogue>[3],
    ) {
      // A photo is asked about without any earlier conversation.
      const sessionContext = route?.hasPhoto
        ? undefined
        : sessionBlockReader({
            storage: bound,
            session: input.session,
            execution: execution.execution,
            option: selected?.option,
          });
      const block = await sessionContext?.();
      const windows = [
        selected?.option?.contextWindowTokens,
        execution.provider.capabilities.contextWindowTokens,
      ].filter((value): value is number => value !== undefined);
      const window =
        windows.length &&
        windows.every(value => Number.isSafeInteger(value) && value > 0)
          ? Math.min(...windows)
          : undefined;
      const measured = window !== undefined;
      if (owner && selected)
        history = await remoteConversationDialogue(
          boundInput,
          history,
          selected,
          execution,
          owner,
          block ? sessionBlockCost(block) : 0,
          measured ? { defer: true } : undefined,
        );
      if (sessionContext) history = { ...history, sessionContext };
      const sizing =
        owner && selected && measured
          ? createMeasuredConversationHistoryOwner({
              request: boundInput,
              selected,
              execution,
              owner,
              window: window!,
              reserved: block ? sessionBlockCost(block) : 0,
              current: () => history,
              accept: value => {
                history = value;
              },
            })
          : undefined;
      const prepared = prepare();
      return {
        ...prepared,
        historyIsCurrent: () => prepare().historyIsCurrent(),
        historySizing: sizing,
      };
    },
    // The opening never sees restored history. Reproof here can still replace
    // its local candidate before search, mutation actions, or the first runner
    // receive it. This shares the one readmission allowed during preparation.
    async prepareAfterOpening(opening: {
      readonly done: Promise<unknown>;
      /** Resolves with the review, or earlier when the review is late. */
      readonly settledOrLate?: () => Promise<void>;
      ready(): void;
      dispose(): void;
    }) {
      opening[history.recoveredOwnerIsCurrent ? 'dispose' : 'ready']();
      // A combined preview is reviewed before the answer request, so the two do
      // not compete for one model. A late review never holds the answer.
      await (opening.settledOrLate?.() ?? opening.done);
      return (await recoverImplicitOnce()) ? prepare() : undefined;
    },
  };
}
