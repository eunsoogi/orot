import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  autoLocalConversationMemoryIdPrefix,
  createManualHistoryRepository,
} from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { authoredPlanModel } from '../../aiFeatures/integration/testSupport/syntheticAuthoredPlan';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  createOrdinaryConversationMemoryEnrollmentStore,
  type LocalConversationMemoryScope,
} from '../../storage/ordinaryConversationMemoryEnrollment';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { entryIntentSender } from '../entryIntentSender';
import { runRagConversationTurn } from '../service';
import {
  ordinaryMemoryPlanFixture,
  testOrdinaryMemoryOwner,
} from '../testSupport/ordinaryMemoryPlanFixture';

const preference = 'For future replies, I prefer concise answers.';
const routine = 'I practice the guitar every Monday.';
const at = '2026-11-26T00:00:00.000Z';
const tool = 'save-ordinary-conversation-memory';

const cases = [
  { mode: 'preference', question: preference, authored: true, saves: true },
  { mode: 'current fact', question: routine, authored: true, saves: true },
  {
    mode: 'question',
    question: 'Do I practice the guitar every Monday?',
    authored: false,
    saves: false,
  },
  {
    mode: 'hypothesis',
    question: 'If I practiced the guitar every Monday, I might improve.',
    authored: false,
    saves: false,
  },
  {
    mode: 'assistant output',
    question: preference,
    authored: true,
    saves: false,
  },
  { mode: 'retired', question: preference, authored: true, saves: false },
  { mode: 'opted out', question: preference, authored: true, saves: false },
] as const;

test.each(cases)(
  'the root send handler commits only a current authored memory: $mode',
  async ({ mode, question, authored, saves }) => {
    const directory = mkdtempSync(join(tmpdir(), 'root-conversation-memory-'));
    const path = join(directory, 'memory.sqlite');
    const f = openSqliteTestDatabase(path);
    const manualHistory = createManualHistoryRepository(f.database);
    let store: ReturnType<typeof createConversationSessions> | undefined;
    let release = () => {};
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let pending: Promise<boolean> | undefined;
    try {
      await prepareBorrowedDatabase(f.database);
      const storage = createConversationArtifactStorage(f.database);
      const owner = testOrdinaryMemoryOwner();
      // The stock handler receives the actual Plan provider backed by an inert transport.
      const output =
        mode === 'assistant output' ? routine : 'Synthetic answer.';
      const { provider, requests } = ordinaryMemoryPlanFixture(
        tool,
        output,
        mode !== 'assistant output' ? 'nominated' : 'omitted',
        { nominateWhenOffered: true, statement: question },
      );
      const model = { providerId: provider.id, modelId: authoredPlanModel };
      const lease = await storage.continuousSession(
        model,
        'synthetic-root-memory',
        at,
        new AbortController().signal,
      );
      const { selected, consent } = publicEvidenceFixture();
      const externalSearch = jest.fn(async () => {
        throw new Error('Unexpected external search');
      });
      const send = createRagConversationService({
        selectedAi: async () => ({
          ...selected,
          selection: model,
          modelId: model.modelId,
          provider,
          option: { ...selected.option, provider },
        }),
        consent,
        queryConsent: { authorize: async () => 'denied' },
        externalEvidence: { search: externalSearch },
        loadLocalData: async () => ({
          ...localData([]).data,
          openConversationArtifactStorage: async () => storage,
        }),
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
      });
      const scope =
        mode === 'current fact' ? 'authored-routine' : 'reply-preferences';
      const enrollment = createOrdinaryConversationMemoryEnrollmentStore(
        f.database,
        scope,
      );
      const deviceEpoch = 'a'.repeat(64);
      const grant = await enrollment.replace(
        await enrollment.read(),
        mode === 'opted out' ? null : deviceEpoch,
        () => true,
      );
      const capture = async (requested: LocalConversationMemoryScope) =>
        requested !== scope || !grant || mode === 'opted out'
          ? undefined
          : {
              scope: requested,
              database: f.database,
              deviceEpoch,
              generation: grant.generation,
              isCurrent: () => true,
            };
      let sequence = 0;
      store = createConversationSessions({
        continuousSession: async () => ({ ...lease, model }),
        execution: owner.execution,
        captureTemplateSelection: input => ({
          current: () => true,
          sameChoice: () => true,
          recheckOwner: signal =>
            storage.validateWarmLease(model, lease, signal, input.requestId),
        }),
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => 'synthetic-turn-' + ++sequence,
          now: () => at,
        }),
        restoreSession: async () => [],
        restoreSessionPage: async () => ({
          turns: [],
          taskCards: [],
          nextCursor: null,
        }),
        ordinaryMemory: {
          capture,
          save(receipt, source, current) {
            pending = held.then(() =>
              saveOrdinaryConversationMemoryNote(
                receipt,
                source,
                true,
                current,
              ),
            );
            return pending;
          },
        },
      });
      store.setRootConversationVisible(true);
      await store.synchronizeModel();
      const id = store.getSnapshot().activeId;
      store.setDraft(id, question);
      await store.send(id, entryIntentSender(store, id, send, 'composer'));
      expect(
        store
          .getSnapshot()
          .sessions.find(session => session.id === id)
          ?.messages.at(-1)?.content,
      ).toContain(output);
      const offer = requests.find(request =>
        request.tools?.some(capability => capability.name === tool),
      );
      // The list is the same whether or not this turn has words to save.
      expect(offer).toBeDefined();
      const handled = requests.find(request =>
        request.messages.some(
          message =>
            'type' in message &&
            message.type === 'function_call_output' &&
            message.callID === 'nomination',
        ),
      );
      if (mode !== 'assistant output') {
        expect(offer?.transportScope).toBeDefined();
        expect(handled?.transportScope).toBe(offer?.transportScope);
        expect(handled?.messages).toContainEqual(
          expect.objectContaining({
            type: 'function_call_output',
            callID: 'nomination',
            output: authored
              ? JSON.stringify({
                  status: mode === 'opted out' ? 'ignored' : 'staged',
                })
              : expect.stringContaining('nothing_to_act_on'),
          }),
        );
      } else expect(handled).toBeUndefined();
      expect(externalSearch).not.toHaveBeenCalled();
      const completions = await storage.listCompletionIdentities();
      expect(completions).toHaveLength(1);
      const noteId =
        autoLocalConversationMemoryIdPrefix + completions[0]!.messageId;
      // Hold the real writer until the visible answer and its durable source exist.
      expect(await manualHistory.list()).toEqual([]);
      if (mode === 'retired') store.dispose();
      release();
      if (saves || mode === 'retired') {
        expect(pending).toBeDefined();
        expect(await pending).toBe(saves);
      } else expect(pending).toBeUndefined();
      // Read from a separate connection so this check cannot use session state.
      const reader = openSqliteTestDatabase(path);
      try {
        const notes = await createManualHistoryRepository(
          reader.database,
        ).list();
        expect(
          notes.map(({ id: savedId, details }) => ({ id: savedId, details })),
        ).toEqual(saves ? [{ id: noteId, details: question }] : []);
      } finally {
        reader.close();
      }
    } finally {
      release();
      await pending?.catch(() => undefined);
      store?.dispose();
      f.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
