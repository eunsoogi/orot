import { openSavedConversationParent } from './openSavedGeneratedParent';
import { selectedVisitContent } from './rebindConversationVisitCandidates';
import { registerBoundCaptureAuthority } from './boundCaptureAuthority';
import { registerConversationParentReadOwner } from './conversationParentReadOwner';
import { registerConversationHistoryReadOwner } from './conversationHistoryReadOperation';
import { createBoundConversationCaptureOwner } from './boundConversationCapture';
import { createConversationCaptureOwner } from './conversationCaptureBatch';
import type { SqlDatabase } from '@orot/storage';
import type {
  ArtifactDiscovery,
  ArtifactMetadata,
} from '../../healthEvidence/artifactDiscovery';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { restoreConversationArtifact } from './restoreConversationArtifact';
import { restoreConversationSessionPage } from './conversationSessionRestoration';
import { fingerprint } from './evidenceUtils';
import { closedToReader, modelReader } from './modelReader';
import { answerClosed } from '../../storage/rewrittenAnswer';
import { conversationSearchText } from './conversationSearchText';
import {
  treatmentArtifactPredicate,
  treatmentSessionPrefix,
} from '../../storage/treatmentSessionIdentity';

type Metadata = ArtifactMetadata & { readonly type: 'conversation_turn' };
type Content = { readonly question: string; readonly answer: string };
function cursor(value: string | undefined): number | null {
  if (value === undefined) return null;
  const key = Number(value);
  if (!/^[1-9]\d{0,15}$/u.test(value) || !Number.isSafeInteger(key))
    throw new RangeError('Invalid conversation cursor.');
  return key;
}

/** Search the authoritative encrypted store, revalidating every result before matching private text. */
export function createConversationArtifactDiscovery(input: {
  readonly database: SqlDatabase;
  readonly storage: ReturnType<typeof createConversationArtifactStorage>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly data: AiFeatureLocalData;
}) {
  const boundCaptureOwner = createBoundConversationCaptureOwner(input);
  const read = async (
    id: string,
    signal = new AbortController().signal,
    selectedQuestions = false,
  ) => {
    const saved = await restoreConversationArtifact({
      ...input,
      id,
      signal,
      boundCaptureOwner,
    });
    if (!saved) return null;
    const questions = selectedQuestions
      ? saved.visitQuestions?.candidates
      : undefined;
    if (selectedQuestions && !questions?.length) return null;
    const metadata: Metadata = {
      type: 'conversation_turn',
      id: saved.id,
      originFeature: 'record_conversation',
      originSession: saved.sessionId,
      createdAt: saved.createdAt,
      eventTime: null,
      revision: saved.revision,
      providerId: saved.providerId,
      modelId: saved.modelId,
      completion: saved.status,
      review: 'unreviewed',
    };
    return {
      metadata,
      content: questions
        ? selectedVisitContent(questions)
        : { question: saved.question, answer: saved.answer },
      sources: saved.sources,
      sourceStatus: saved.sourceStatus,
    };
  };
  const capture: {
    readonly captureOwner?: ReturnType<typeof createConversationCaptureOwner>;
  } = {
    captureOwner: createConversationCaptureOwner({
      ...input,
      boundCaptureOwner,
    }),
  };
  const revalidateSession = async (
    reads: Pick<typeof input.storage, 'readSessionMany'>,
    sessionId: string,
    version: number,
    items: readonly { readonly id: string; readonly revision: string }[],
    signal: AbortSignal,
  ) => {
    if (signal.aborted) return false;
    const values = await reads.readSessionMany(
      sessionId,
      version,
      items.map(item => item.id),
    );
    return (
      !signal.aborted &&
      values.every((value, index) =>
        Boolean(value && fingerprint(value) === items[index]!.revision),
      )
    );
  };
  const discovery = {
    ...capture,
    read,
    readForModel: modelReader(input.database, read),
    openSaved: openSavedConversationParent.bind(null, input),
    async revalidatePage(
      items: readonly { readonly id: string; readonly revision: string }[],
      signal: AbortSignal,
    ) {
      if (signal.aborted) return false;
      const values = await input.storage.readMany(items.map(item => item.id));
      return (
        !signal.aborted &&
        values.every((value, index) =>
          Boolean(value && fingerprint(value) === items[index]!.revision),
        )
      );
    },
    listSessions: input.storage.listSessions,
    activeSessionVersion: input.storage.activeSessionVersion,
    revalidateSession: (
      ...args: Parameters<typeof revalidateSession> extends [
        unknown,
        ...infer Rest,
      ]
        ? Rest
        : never
    ) => revalidateSession(input.storage, ...args),
    readSession: (request: {
      readonly sessionId: string;
      readonly cursor?: { readonly createdAt: string; readonly id: string };
      readonly limit?: number;
      readonly ids?: readonly string[];
      readonly signal: AbortSignal;
    }) =>
      restoreConversationSessionPage({
        ...input,
        ...request,
        boundCaptureOwner,
      }),
    async search({
      query,
      cursor: next,
      limit,
      signal,
      forModel,
    }: Parameters<ArtifactDiscovery<Metadata, Content>['search']>[0] & {
      readonly forModel?: boolean;
    }) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 20 ||
        query.length > 240 ||
        (next && next.length > 16)
      )
        throw new RangeError('Invalid conversation search.');
      if (signal?.aborted)
        throw new Error('Conversation search was cancelled.');
      const before = cursor(next);
      await input.storage.currentGeneration();
      const result = await input.database.execute(
        `SELECT a.rowid AS scan_key, a.id FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0 WHERE s.id NOT LIKE ? AND NOT (${treatmentArtifactPredicate}) AND NOT ${answerClosed('a')} AND (? IS NULL OR a.rowid < ?) ORDER BY a.rowid DESC LIMIT ?`,
        [`${treatmentSessionPrefix}%`, before, before, limit + 1],
      );
      const rows = result.rows.slice(0, limit);
      const closed = await closedToReader(input.database, rows, forModel);
      const items: Metadata[] = [];
      const itemCursors: string[] = [];
      let unavailableCount = 0;
      const needle = query.trim().normalize('NFKC').toLowerCase();
      for (const row of rows) {
        if (
          typeof row.id !== 'string' ||
          typeof row.scan_key !== 'number' ||
          !Number.isSafeInteger(row.scan_key) ||
          row.scan_key < 1
        )
          throw new Error('Invalid conversation identity.');
        if (closed.has(row.id)) continue;
        const saved = await input.storage.read(row.id);
        if (!saved || saved.citations === undefined) {
          unavailableCount += 1;
          continue;
        }
        if (!needle || conversationSearchText(saved).includes(needle)) {
          const detail = await read(row.id, signal);
          if (detail && detail.metadata.revision === fingerprint(saved)) {
            items.push(detail.metadata);
            // Internal cursor follows this admitted row, even when earlier rows were skipped.
            itemCursors.push(String(row.scan_key));
          } else unavailableCount += 1;
        }
      }
      if (signal?.aborted)
        throw new Error('Conversation search was cancelled.');
      const last = rows.at(-1);
      return {
        items,
        itemCursors,
        unavailableCount,
        nextCursor:
          result.rows.length > limit && last ? String(last.scan_key) : null,
      };
    },
  };
  registerConversationHistoryReadOwner(discovery, (signal, historyPage) => {
    const operation = input.storage.beginReadOperation?.(signal, {
      historyPage,
    });
    if (!operation) return undefined;
    return {
      storage: input.storage,
      get healthContextReportScope() {
        return operation.healthContextReportScope;
      },
      readToolTurnsSnapshot: operation.readToolTurnsSnapshot,
      readSession: request =>
        restoreConversationSessionPage({
          ...input,
          ...request,
          boundCaptureOwner,
          readOperation: operation,
        }),
      revalidateSession: (...args) => revalidateSession(operation, ...args),
      dispose: operation.dispose,
    };
  });
  registerConversationParentReadOwner(discovery, input.storage, input.data);
  registerBoundCaptureAuthority(
    boundCaptureOwner,
    discovery,
    input.storage,
    input.registry,
  );
  return discovery;
}
