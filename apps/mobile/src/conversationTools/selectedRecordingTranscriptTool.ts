import { plainQuerySchema } from './evidenceSearchQuery';
import { conversationToolDescriptions } from './conversationToolDeclarations';
import { conversationToolIds } from './conversationToolDeclarations';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { createLocalEvidenceSearchTool } from '../aiFeatures/integration/evidenceSearchTool';
import { createLocalEvidenceSnapshot } from '../aiFeatures/integration/evidenceSnapshot';
import { indexChangedFeatureEvidence } from '../aiFeatures/integration/featureEvidenceSnapshot';
import { privateEvidenceRagForTurn } from '../aiFeatures/integration/privateEvidenceRag';

type SelectedRecording = Readonly<{
  sourceId: string;
  isCurrent: () => boolean;
  /** What the recording held when the question started. */
  initial?: RecordingSnapshot;
}>;

type RecordingSnapshot = Awaited<
  ReturnType<AiFeatureLocalData['readCandidates']>
>;

/** Exactly one app-selected saved recording; raw source IDs are never model parameters. */
export function createSelectedRecordingTranscriptTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  selected: SelectedRecording,
  protectedCurrent: () => Promise<boolean> = async () => selected.isCurrent(),
): EvidenceSearchTool {
  const { sourceId, isCurrent } = selected;
  const rag = privateEvidenceRagForTurn(data.rag, registry);
  const tool = createLocalEvidenceSearchTool({
    id: conversationToolIds.recordingTranscript,
    sourceKind: 'personal_record',
    maxResults: 6,
    rag,
    registry,
    prepareChunks: (chunks, signal) =>
      indexChangedFeatureEvidence(rag, { chunks }, signal),
    async loadSnapshot(query, request) {
      const { signal, allowedScope } = request;
      const current = () => !signal.aborted && isCurrent();
      if (!current() || !(await protectedCurrent()) || !current())
        throw new Error('Selected recording expired.');
      if (!allowedScope.sourceKinds.includes('personal_record'))
        throw new Error('Selected transcript access is not allowed.');
      const allowed =
        allowedScope.sourceIds &&
        registry.localSourceIds(allowedScope.sourceIds);
      if (allowed && !allowed.includes(sourceId))
        throw new Error('Selected recording is out of scope.');
      const live = await data.readCandidates(query, signal, {
        selection: 'saved_recording_transcript',
        sourceIds: [sourceId],
        ...(allowedScope.timeRange
          ? { timeRange: allowedScope.timeRange }
          : {}),
      });
      if (!current() || !(await protectedCurrent()) || !current())
        throw new Error('Selected recording expired.');
      // Deleted while the question ran: it still rests on what it started with.
      const snapshot =
        live.dependencies.length || !selected.initial ? live : selected.initial;
      // Fail closed on any inconsistent adapter result instead of widening the tool.
      const record = snapshot.dependencies[0];
      if (
        snapshot.dependencies
          .slice(1)
          .some(
            item =>
              item.kind !== 'transcript_segment' ||
              item.record.recordingSourceId !== sourceId,
          ) ||
        record?.kind !== 'source_record' ||
        record.record.id !== sourceId ||
        record.record.sourceKind !== 'audio_recording' ||
        snapshot.candidates.some(
          item =>
            item.kind !== 'transcript_segment' ||
            item.record.recordingSourceId !== sourceId,
        )
      )
        throw new Error('Invalid selected recording snapshot.');
      const ids = snapshot.candidates.map(item => ({
        kind: item.kind,
        id: item.record.id,
      }));
      const chunks = await data.loadCurrentChunks(ids, signal);
      const stale = await data.loadStaleArtifacts(ids, signal);
      if (!current() || !(await protectedCurrent()) || !current())
        throw new Error('Selected recording expired.');
      for (const id of await data.findIdentifiers(
        JSON.stringify(snapshot.candidates),
        signal,
      ))
        registry.registerSensitiveIdentifier(id);
      if (!current() || !(await protectedCurrent()) || !current())
        throw new Error('Selected recording expired.');
      return createLocalEvidenceSnapshot({
        inventory: snapshot.catalog,
        records: [...snapshot.dependencies, ...snapshot.candidates],
        candidateRecords: snapshot.candidates,
        hasMoreCandidates: snapshot.hasMoreCandidates,
        persistedChunks: chunks,
        loadCurrentPersistedChunks: async () =>
          isCurrent() ? data.loadCurrentChunks(ids) : [],
        staleArtifacts: stale,
        loadCurrentStaleArtifacts: () => data.loadStaleArtifacts(ids),
        repository: data.repository,
        memoryRecords: [],
        memoryStorage: data.memoryStorage,
        registry,
      });
    },
  });
  return {
    ...tool,
    description:
      conversationToolDescriptions['local-saved-recording-transcript'],
    inputSchema: {
      ...plainQuerySchema,
      properties: {
        query: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description:
            'What to find in the one recording the user attached to this question.',
        },
      },
    },
    async search(request, runtime) {
      if (
        request.signal.aborted ||
        !isCurrent() ||
        !(await protectedCurrent()) ||
        !isCurrent()
      )
        throw new Error('Selected recording expired.');
      const result = await tool.search(request, runtime);
      if (
        request.signal.aborted ||
        !isCurrent() ||
        !(await protectedCurrent()) ||
        !isCurrent()
      )
        throw new Error('Selected recording expired.');
      return result;
    },
  };
}
