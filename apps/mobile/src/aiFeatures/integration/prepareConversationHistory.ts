import { createMeasuredConversationHistoryOwner } from './measuredConversationHistory';
import {
  loadFreshConversationDialogue,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import { discoveryPromptStorage } from './conversationParentReadOwner';
import { remoteDialogueOwner } from './remoteDialogueOwner';
import {
  sessionBlockCost,
  sessionBlockReader,
} from '../../carriedSummary/sessionBlock';
import { conversationHistoryFits } from './conversationHistoryFits';
import { remoteConversationDialogue } from './remoteConversationDialogue';
import { loadConversationHistory } from './conversationHistorySources';
import { createResearchInputTracker } from './researchInputTracker';
import type { ConversationEntryContext } from './conversationIntent';
import { explicitConversationLiteratureRoute } from './explicitConversationLiteratureRoute';
import { optionalPossibilityLiteratureRequest } from '../../ragConversation/literatureIntent';

/** Read the earlier dialogue once, when the request starts. The answer rests on
 * that text whatever happens to the records meanwhile. */
export async function prepareConversationHistory(
  input: Parameters<typeof loadFreshConversationDialogue>[0],
  report: object | null | undefined,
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
  // Bind one protected reader, including for an older discovery adapter.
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
  let history: FreshConversationHistory =
    (await loadFreshConversationDialogue(
      boundInput,
      recoverImplicitHistory,
      // A route with an owner applies its budget in the context workflow.
      !owner && selected ? conversationHistoryFits(selected) : undefined,
    )) ??
    (await loadConversationHistory({ ...boundInput, recoverImplicitHistory }));
  const researchInputs = createResearchInputTracker(
    input.registry,
    input.data,
    input.session?.id,
  );
  const prepare = () => {
    return {
      history,
      researchInputs,
      externalResearchScope: {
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
              current: () => history,
              accept: value => {
                history = value;
              },
            })
          : undefined;
      const prepared = prepare();
      return { ...prepared, historySizing: sizing };
    },
    /** The opening never sees restored history. A late review never holds the
     * answer, so the two do not compete for one model for long. */
    async waitForOpening(opening: {
      readonly done: Promise<unknown>;
      /** Resolves with the review, or earlier when the review is late. */
      readonly settledOrLate?: () => Promise<void>;
      ready(): void;
      dispose(): void;
    }) {
      opening[history.recovered ? 'dispose' : 'ready']();
      await (opening.settledOrLate?.() ?? opening.done);
    },
  };
}
