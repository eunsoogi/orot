import { conversationToolDescriptions } from './conversationToolDeclarations';
import type {
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type {
  SavedRecording,
  SavedRecordingWords,
} from '../healthEvidence/savedRecordingCatalog';
import { conversationToolIds } from './conversationToolDeclarations';
import {
  recordingCandidates,
  savedRecordingGaps,
  unavailableRecording,
} from './savedRecordingCandidates';
import {
  localRecordedPrefix,
  parseSavedRecordingRequest,
  savedRecordingInputSchema,
} from './savedRecordingRequest';
import { createSelectedRecordingTranscriptTool } from './selectedRecordingTranscriptTool';

/** Remembers which user request already got a question instead of a
 * transcript. Until the user answers in a new request, the model gets the
 * same question back, so it can never pick a recording by itself. */
export interface RecordingChoiceTurn {
  asked: SavedRecordingWords | undefined;
}

/** For a call that serves many requests: a new request starts a new turn,
 * because only it can carry the user's answer. */
export function recordingChoiceByRequest() {
  let current: { id: string; turn: RecordingChoiceTurn } | undefined;
  return (id: string): RecordingChoiceTurn => {
    if (current?.id !== id) current = { id, turn: { asked: undefined } };
    return current.turn;
  };
}

/**
 * Finds the saved recording a user names and reads it with the same bounded
 * transcript read as the composer picker. It opens no recording and returns
 * no transcript unless exactly one recording matches.
 */
export function createSavedRecordingTranscriptTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  turn: RecordingChoiceTurn = { asked: undefined },
): EvidenceSearchTool {
  return {
    id: conversationToolIds.recordingTranscript,
    description:
      conversationToolDescriptions['local-saved-recording-transcript'],
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    inputSchema: savedRecordingInputSchema,
    parseInput: value =>
      parseSavedRecordingRequest(value) as JsonObject | undefined,
    async search(request, runtime) {
      const parsed = parseSavedRecordingRequest(request.input);
      if (!parsed || !data.findSavedRecordings)
        throw new Error('The saved recording request is invalid.');
      const { query, title, visit } = parsed;
      const { recordedAt, unclear } = localRecordedPrefix(parsed.recordedAt);
      const asked = turn.asked;
      const words = asked ?? { title, recordedAt, visit };
      const matches = inScope(
        await data.findSavedRecordings(words, request.signal),
        request,
        registry,
      );
      const [only] = matches;
      if (!only)
        return unavailableRecording(request, savedRecordingGaps.missing);
      if (asked || unclear || matches.length > 1) {
        turn.asked = words;
        return recordingCandidates(data, registry, request, matches);
      }
      const read = createSelectedRecordingTranscriptTool(data, registry, {
        sourceId: only.id,
        // Also used to revalidate the evidence after this request has ended,
        // so it follows the database and not the request's signal.
        isCurrent: () => data.isCurrentDatabase?.() !== false,
      });
      const result = await read.search(
        { ...request, input: { query } },
        runtime,
      );
      // An empty read has no transcript to quote. Say so instead of
      // returning an empty result that reads as a silent recording.
      return 'items' in result && !result.items.length
        ? unavailableRecording(request, savedRecordingGaps.untranscribed)
        : result;
    },
  };
}

/** The turn's own source and time limits also bound what may be listed. */
function inScope(
  rows: readonly SavedRecording[],
  { allowedScope }: EvidenceSearchRequest,
  registry: LocalEvidenceReferenceRegistry,
) {
  if (!allowedScope.sourceKinds.includes('personal_record')) return [];
  const ids =
    allowedScope.sourceIds && registry.localSourceIds(allowedScope.sourceIds);
  const range = allowedScope.timeRange;
  return rows.filter(row => {
    const time = Date.parse(row.createdAt);
    return (
      (!ids || ids.includes(row.id)) &&
      (!range ||
        (time >= Date.parse(range.fromInclusive) &&
          time < Date.parse(range.toExclusive)))
    );
  });
}
