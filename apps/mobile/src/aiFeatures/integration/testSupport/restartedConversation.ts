import './remoteConversationKeychain';
import type { ToolCall } from '@orot/model-runtime';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { publishCarriedSummary } from '../../../storage/carriedSummaryStore';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationProcess } from '../../../storage/conversationSessionStarts';
import {
  sessionFixture,
  selectForModel,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  type SelectableModel,
} from './closedAnswerRoutes';

type Services = Parameters<typeof conversationServices>[0];
const { signal } = new AbortController();
const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();

/** What an earlier turn says, so a request that holds it is easy to find. */
export const earlierTurn = /이전(?:질문|답변)\d+끝/gu;
export const earlierIn = (text: string) => [
  ...new Set(text.match(earlierTurn) ?? []),
];

function leaves(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object'
    ? Object.values(value).flatMap(leaves)
    : [];
}
/** The blocks that a request body holds, as the model reads them. */
export const blocksIn = (body: string) =>
  leaves(JSON.parse(body)).filter(text => text.startsWith('{"notice":'));
/** The body from its first byte to the end of the block. */
export function startOf(body: string) {
  const block = JSON.stringify(blocksIn(body)[0]).slice(1, -1);
  const end = body.indexOf(block);
  if (end < 0) throw new Error('The request holds no block.');
  return body.slice(0, end + block.length);
}

/** One stored conversation that apps open one after the other. */
export async function restartedConversation(
  path: string,
  model: SelectableModel,
  turns: number,
  reply: (body: string, index: number) => string | ToolCall = () =>
    conversationAnswer,
) {
  const first = await sessionFixture(path);
  let opened: ReturnType<typeof createHealthEvidenceTestDatabase> =
    first.fixture;
  let storage = first.storage;
  const { session } = first;
  let count = 0;
  const save = async (n = ++count) => {
    const row = {
      id: `turn-${n}`,
      sessionId: session.id,
      createdAt: at(n),
      question: `이전질문${n}끝`,
    };
    await storage.startRequest({ ...row, sessionVersion: 0 });
    await storage.append({
      ...row,
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      answer: `이전답변${n}끝`,
      sources: [],
    });
  };
  const { bodies, restore, selection } = await selectSyntheticModel(
    model,
    reply,
  );
  /** What every screen does when Conversation opens. */
  const enter = () =>
    storage.continuousSession(selection, 'unused', at(count + 1), signal);
  const known = conversationProcess.id;
  await selectForModel(opened.database, session.id, selection);
  await enter();
  for (let n = 0; n < turns; n++) await save();
  return {
    get db() {
      return opened.database;
    },
    get storage() {
      return storage;
    },
    session,
    bodies,
    enter,
    save,
    /** A summary that was written from one saved turn. */
    async publish(claims: readonly string[], turn: string) {
      const { rows } = await opened.database
        .execute('SELECT body FROM carried_summary')
        .catch(() => ({ rows: [] }));
      const stored = String(rows[0]?.body ?? '').trim();
      const token = stored ? JSON.parse(stored).token : undefined;
      return publishCarriedSummary(opened.database, {
        ...(token ? { previousToken: token } : {}),
        claims,
        sources: [
          { kind: 'turn', id: turn, revision: '', sessionId: session.id },
        ],
        settled: [],
        createdAt: at(count),
      });
    },
    /** The process ends and a new one opens the same file. */
    async restart() {
      opened.close();
      opened = createHealthEvidenceTestDatabase(path);
      storage = createConversationArtifactStorage(opened.database);
      conversationProcess.id = `${conversationProcess.id}+`;
      return enter();
    },
    /** The bodies of the requests that one question leads to. */
    async ask(
      question = '고마워요.',
      observer: Partial<RagConversationObserver> = {},
    ) {
      const from = bodies.length;
      const outcome = await conversationServices({
        db: opened.database,
        storage,
      } as Services).sendRagMessage(question, [], signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: session,
        ...observer,
      });
      return { outcome, sent: bodies.slice(from) };
    },
    close() {
      conversationProcess.id = known;
      restore();
      opened.close();
    },
  };
}
