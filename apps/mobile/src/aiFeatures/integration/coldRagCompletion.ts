import { isObject } from '../../ragConversation/taskHistory';
import type { HistoricalDialogueParent } from '../../storage/protectedPromptHistory';
import {
  parseColdDialogueParents,
  type ColdDialogueCurrent,
} from './coldPromptDialogue';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { JsonObject, JsonValue } from '@orot/model-runtime';
import type { ConversationEntryContext } from './conversationIntent';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

export interface ColdRagCompletion {
  version: 1 | 2 | 3;
  measuredDialogue?: true;
  priorDialogueSummary?: string;
  /** User-facing notice is distinct from the model-only closed-turn marker. */
  priorDialogueNoticeOmitted?: boolean;
  remoteDialogue?: import('./remoteDialogueGuard').RemoteDialogueProof;
  historicalDialogueParents?: readonly HistoricalDialogueParent[];
  entryContext: ConversationEntryContext | null;
  priorDialogue: readonly { question: string; answer: string }[];
  priorUserReports: readonly string[];
  priorDialogueOmitted?: boolean;
  historySources: readonly EvidenceReference[];
  reportReferences: readonly EvidenceReference[];
  localRetrievalFailed: boolean;
}

/** Completion lineage comes from protected live capture, never from regenerated model history. */
export async function readColdRagCompletion(
  reconstruction: JsonObject,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
  dialogueCurrent?: ColdDialogueCurrent,
): Promise<ColdRagCompletion> {
  const saved = reconstruction.completion as unknown as ColdRagCompletion;
  if (
    !saved ||
    ![1, 2, 3].includes(saved.version) ||
    (saved.measuredDialogue !== undefined &&
      (saved.measuredDialogue !== true || saved.version !== 3)) ||
    (saved.priorDialogueSummary !== undefined &&
      (saved.measuredDialogue !== true ||
        typeof saved.priorDialogueSummary !== 'string' ||
        !saved.priorDialogueSummary)) ||
    (saved.priorDialogueNoticeOmitted !== undefined &&
      (saved.measuredDialogue !== true ||
        typeof saved.priorDialogueNoticeOmitted !== 'boolean' ||
        (saved.priorDialogueNoticeOmitted &&
          saved.priorDialogueOmitted !== true))) ||
    !Array.isArray(saved.priorDialogue) ||
    saved.priorDialogue.some(
      turn =>
        !turn ||
        typeof turn.question !== 'string' ||
        typeof turn.answer !== 'string',
    ) ||
    !Array.isArray(saved.priorUserReports) ||
    saved.priorUserReports.some(value => typeof value !== 'string') ||
    (saved.priorDialogueOmitted !== undefined &&
      typeof saved.priorDialogueOmitted !== 'boolean') ||
    !Array.isArray(saved.historySources) ||
    !Array.isArray(saved.reportReferences) ||
    typeof saved.localRetrievalFailed !== 'boolean' ||
    (saved.entryContext !== null &&
      (!saved.entryContext ||
        typeof saved.entryContext.entryKey !== 'string' ||
        // A checkpoint saved before Health Record Summary was removed may
        // still name it; it replays with its saved input and creates nothing.
        ![
          'conversation',
          'health-summary',
          'possibilities',
          'visit-questions',
          'medical-literature',
        ].includes(saved.entryContext.intent)))
  )
    throw new Error('Cold completion inputs unavailable.');
  if (saved.version === 1 && saved.historicalDialogueParents !== undefined)
    throw new Error('Unexpected legacy dialogue scope.');
  if (saved.version !== 1) {
    const covered = saved.version === 3 ? saved.remoteDialogue?.covered : 0;
    const parents = parseColdDialogueParents(saved.historicalDialogueParents);
    if (
      !parents ||
      typeof covered !== 'number' ||
      !Number.isSafeInteger(covered) ||
      covered < 0 ||
      parents.length !== saved.priorDialogue.length + covered ||
      saved.historySources.length ||
      !dialogueCurrent ||
      !(await dialogueCurrent(signal, parents))
    )
      throw new Error('Cold dialogue ownership changed.');
  }
  const sources = [...saved.historySources, ...saved.reportReferences];
  if (
    signal.aborted ||
    sources.some(source => !source || !registry.resolve(source)) ||
    (sources.length && !(await registry.revalidateEvidence(sources, signal))) ||
    signal.aborted
  )
    throw new Error('Cold completion lineage changed.');
  return JSON.parse(JSON.stringify(saved));
}

/** A durable descriptor is not a result seal. Only a previously chosen report
 * route on the now-claimed request can mark the new live validator attempt. */
export function coldPossibilityIntent(
  context: JsonValue | undefined,
  entry: ColdRagCompletion['entryContext'],
) {
  if (
    entry?.intent !== 'possibilities' ||
    !isObject(context) ||
    context.intent !== 'possibilities' ||
    context.photoAttachment === true
  )
    return;
  if (
    context.explicitPossibilityChoice === true &&
    entry.typedPossibilityReport !== true
  )
    return 'explicit';
  if (
    entry.typedPossibilityReport === true &&
    context.typedPossibilityReport === true &&
    context.authoredCurrentRequest === true
  )
    return 'typed';
}
