import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessions } from '../conversationSessions';
import {
  openVerifiedResumeJournalFixture,
  verifiedResumeJournalRunner,
} from '../testSupport/verifiedResumeJournalRunner';
import {
  verifiedResumeJournalProvider,
  revocableVerifiedJournalConsent,
} from '../testSupport/verifiedResumeJournalProvider';
const question = '기록에 있는 지난주 측정값을 요약해 줘.';
const nextQuestion = '이전 측정값 요약을 한 문장으로 정리해 줘.';
const cases = [
  'verified',
  'invalid citation',
  'cancelled',
  'interrupted',
  'consent revoked',
  'consent revoked after terminal',
  'repairable envelope',
] as const;

test.each(
  apiKeyProviders.flatMap(descriptor =>
    cases.map(mode => ({ descriptor, mode })),
  ),
)(
  '$descriptor.displayName keeps the continuation journal and next turn verified through $mode',
  async ({ descriptor, mode }) => {
    const dir = mkdtempSync(join(tmpdir(), 'verified-resume-journal-'));
    const path = join(dir, 'conversation.sqlite');
    const f = await openVerifiedResumeJournalFixture(path);
    const reader = openSqliteTestDatabase(path);
    const readJournal = async () =>
      (
        await reader.database.execute(
          'SELECT input, result FROM conversation_operation_journal',
        )
      ).rows;
    const storage = createConversationArtifactStorage(f.database);
    const { selected, authorize } = publicEvidenceFixture();
    const { consent, revoke, restore, listeners } =
      revocableVerifiedJournalConsent(authorize);
    const modelId = 'synthetic-resume-model';
    const model = { providerId: descriptor.id, modelId };
    const candidate = `합성 측정 기록이 있어요. (${descriptor.id} ${mode})`;
    const accepted = mode === 'verified' || mode === 'repairable envelope';
    const rejectedCandidate = `rejected-envelope-${descriptor.id}`;
    const draft = `pending-draft-${descriptor.id}`;
    let pausedAtFence = false;
    const holdFence = gate();
    const atFence = gate();
    const atProvider = gate();
    const releaseProvider = gate();
    const { calls, provider, didEmitTerminal, startFollowUp } =
      verifiedResumeJournalProvider({
        descriptor,
        candidate,
        draft,
        evidenceId: f.item.evidenceId,
        rejectedCandidate,
        ...(mode === 'consent revoked'
          ? {
              async beforeFirstTerminal() {
                atProvider.open();
                await releaseProvider.wait;
              },
            }
          : {}),
        failure:
          mode === 'invalid citation' || mode === 'repairable envelope'
            ? mode
            : undefined,
      });
    const selectedAi = async () => ({
      ...selected,
      selection: model,
      option: { ...selected.option, provider, modelId },
      provider,
      modelId,
      recipient: descriptor.recipient,
    });
    const data = {
      ...localData([]).data,
      readHealthContext: f.read,
      openConversationArtifactStorage: async () => storage,
      conversationArtifactDiscovery: async () =>
        createConversationArtifactDiscovery({
          database: f.database,
          storage,
          registry: f.registry,
          data,
        }),
    };
    const loadLocalData = async () => data;
    const ports = { selectedAi, registry: f.registry, loadLocalData };
    const sessions = createConversationSessions(
      createConversationSessionOptions(ports),
    );
    const run = verifiedResumeJournalRunner(f, async () => {
      if (!didEmitTerminal() || pausedAtFence) return;
      pausedAtFence = true;
      atFence.open();
      await holdFence.wait;
    });
    const sendTurn = createRagConversationService({
      ...ports,
      consent,
      queryConsent: { authorize: async () => 'authorized' },
      externalEvidence: { search: jest.fn() },
      ragRunner: run,
    });
    const send: typeof sendTurn = (prompt, history, signal, observer) =>
      sendTurn(prompt, history, signal, {
        ...observer,
        suppressContextualOpening: true,
      });
    let pending: ReturnType<typeof sessions.sendPrompt> | undefined;
    try {
      await sessions.synchronizeModel();
      const id = sessions.getSnapshot().activeId;
      pending = sessions.sendPrompt(id, question, send);
      await Promise.race([
        mode === 'consent revoked' ? atProvider.wait : atFence.wait,
        pending.then(() => {
          throw new Error(
            'The turn finished before reaching the expected boundary.',
          );
        }),
      ]);
      expect(run.mock.calls[0]?.[0].continuation).toBeDefined();
      const before = JSON.stringify({
        journal: await readJournal(),
        artifacts: (
          await reader.database.execute(
            'SELECT result_json FROM conversation_artifacts',
          )
        ).rows,
        requests: (
          await reader.database.execute('SELECT * FROM conversation_requests')
        ).rows,
        resumes: (
          await reader.database.execute(
            'SELECT * FROM conversation_workflow_resumes',
          )
        ).rows,
        sessions: sessions.getSnapshot(),
      });
      if (mode === 'cancelled') sessions.cancel(id);
      if (mode === 'interrupted') sessions.dispose();
      if (mode === 'consent revoked') expect(listeners()).toBeGreaterThan(0);
      if (
        mode === 'consent revoked' ||
        mode === 'consent revoked after terminal'
      )
        revoke();
      releaseProvider.open();
      holdFence.open();
      await pending;
      if (mode === 'interrupted') {
        expect(JSON.stringify(await readJournal())).not.toContain(candidate);
        expect(
          (
            await reader.database.execute(
              'SELECT result_json FROM conversation_artifacts',
            )
          ).rows,
        ).toEqual([]);
        for (const marker of [draft, candidate, rejectedCandidate])
          expect(before).not.toContain(marker);
        return;
      }
      const saved = sessions
        .getSnapshot()
        .sessions.find(row => row.id === id)!
        .messages.find(
          message =>
            message.role === 'assistant' && message.content.includes(candidate),
        );
      if (accepted) {
        const source = f.registry.resolve(f.item)!;
        expect(saved?.retainedTurnId).toBeDefined();
        expect(await storage.read(saved!.retainedTurnId!)).toMatchObject({
          answer: expect.stringContaining(candidate),
          citations: [
            expect.objectContaining({ evidenceId: source.evidenceId }),
          ],
          sources: [
            expect.objectContaining({
              reference: expect.objectContaining({
                evidenceId: source.evidenceId,
              }),
            }),
          ],
          status: 'complete',
        });
      } else {
        expect(saved).toBeUndefined();
        expect(JSON.stringify(await readJournal())).not.toContain(candidate);
      }
      restore();
      startFollowUp();
      await sessions.sendPrompt(id, nextQuestion, send);
      const next = run.mock.calls.find(
        ([options]) => options.question === nextQuestion,
      )?.[0];
      expect(next?.question).toBe(nextQuestion);
      const matching =
        next?.validatedPriorTurns?.filter(turn =>
          turn.answer.includes(candidate),
        ) ?? [];
      expect(matching).toHaveLength(accepted ? 1 : 0);
      expect(JSON.stringify(next?.previousMessages)).not.toContain(candidate);
      const wire = JSON.stringify(calls.at(-1));
      expect(wire.split(candidate)).toHaveLength(accepted ? 2 : 1);
      expect(wire).not.toContain(rejectedCandidate);
      for (const marker of [draft, candidate, rejectedCandidate])
        expect(before).not.toContain(marker);
      if (mode === 'repairable envelope') {
        expect(calls).toHaveLength(3);
        expect(JSON.stringify(calls[1])).not.toContain(rejectedCandidate);
        expect(JSON.stringify(await readJournal())).not.toContain(
          rejectedCandidate,
        );
      }
    } finally {
      releaseProvider.open();
      holdFence.open();
      sessions.dispose();
      await pending?.catch(() => undefined);
      reader.close();
      f.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
