import '../../../../test-support/mocks/conversationExecution';
import { response } from '../../../ragConversation/testSupport/conversationEnvelopeFixtures';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { installProtection } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { readOverviewPossibilitySelection } from '../../../routes/overview/readOverviewPossibilitySelection';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import {
  coldPossibilityCreatedAt as createdAt,
  coldPossibilityIdentity as identity,
  prepareColdPossibilityReceipt,
} from '../testSupport/coldPossibilityReceiptFixture';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { resumeColdRagConversation } from '../resumeColdRagConversation';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';

test.each([
  'validated shortcut',
  'validated typed request',
  'shortcut nonreport',
  'typed nonreport',
  'foreign entry nonreport',
  'foreign account',
  'unrelated entry',
  'deleted evidence',
] as const)(
  'a resumed Possibility report requires fresh validation and its exact owner: %s',
  async mode => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-cold-possibility-'));
    const path = join(dir, 'retained.sqlite');
    const seed = await healthContextFixture(undefined, path);
    seed.close();
    const before = openSqliteTestDatabase(path);
    let beforeClosed = false;
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    let after: ReturnType<typeof openSqliteTestDatabase> | undefined;
    try {
      let read = createHealthContextReader(before.database);
      const { f, provider, generate, entry } =
        await prepareColdPossibilityReceipt({
          database: before.database,
          report: seed.report,
          currentReader: () => read,
          mode:
            mode === 'typed nonreport'
              ? 'validated typed request'
              : mode === 'foreign entry nonreport'
                ? 'unrelated entry'
                : mode,
        });
      before.close();
      beforeClosed = true;
      after = openSqliteTestDatabase(path);
      read = createHealthContextReader(after.database);
      const reopened = createConversationArtifactStorage(after.database);
      const descriptor = await createConversationColdResumeStorage(
        after.database,
      ).open(identity);
      expect(descriptor?.reconstruction.completion).toMatchObject({
        entryContext: entry,
      });
      if (mode === 'foreign account')
        f.dependencies.selectedAi.mockResolvedValue({
          ...f.selected,
          provider,
          recipient: 'other-account',
        });
      if (mode === 'deleted evidence')
        await createRecordRepository(after.database).delete(
          'health_observation',
          seed.inside.id,
        );
      f.authorize.mockResolvedValue('authorized');
      if (mode.endsWith('nonreport'))
        generate.mockResolvedValueOnce(
          response({
            type: 'result',
            value: { answerKind: 'conversation', answer: '안녕하세요.' },
            citations: [],
          }),
        );
      const turn = createConversationTurnRetention({
        storage: reopened,
        sessionId: identity.sessionId,
        turnId: identity.requestId,
        sessionVersion: identity.sessionVersion,
        createdAt,
        restored: true,
      });
      const onRetentionCandidate = jest.fn(turn.save);
      const coldDatabase = after.database;
      const resume = () =>
        resumeColdRagConversation({
          database: coldDatabase,
          identity,
          dependencies: f.dependencies,
          signal: new AbortController().signal,
          observer: {
            retentionRequestId: identity.requestId,
            retentionSession: {
              id: identity.sessionId,
              version: identity.sessionVersion,
            },
            onWorkflowPauseController: () => {},
            onRetentionCandidate,
          },
        });
      if (mode === 'foreign account') {
        await expect(resume()).rejects.toThrow();
        expect(generate).not.toHaveBeenCalled();
        expect(onRetentionCandidate).not.toHaveBeenCalled();
        expect(await reopened.read(identity.requestId)).toBeNull();
        return;
      }
      const result = await resume();
      expect(result.status).toBe('completed');
      if (result.status !== 'completed')
        throw Error('Expected a completed cold report');
      if (mode.endsWith('nonreport')) {
        expect(generate).toHaveBeenCalledTimes(1);
        expect(result.outcome).toMatchObject({ status: 'answer' });
        expect(onRetentionCandidate).toHaveBeenCalledTimes(1);
        const stored = await reopened.read(identity.requestId);
        expect(stored?.answer).toContain('안녕하세요.');
        expect(stored?.possibilityOriginal).toBeUndefined();
        if (mode !== 'foreign entry nonreport')
          expect(stored?.possibilityConversationOnly).toBe(true);
        return;
      }
      expect(result.outcome.status).toBe('answer');
      expect(generate).toHaveBeenCalledTimes(1);
      expect(onRetentionCandidate).toHaveBeenCalledTimes(1);
      const stored = decodeConversationArtifact(
        String(
          (
            await coldDatabase.execute(
              'SELECT result_json FROM conversation_artifacts WHERE id = ?',
              [identity.requestId],
            )
          ).rows[0]?.result_json,
        ),
      );
      if (mode !== 'deleted evidence')
        expect(await reopened.read(identity.requestId)).toEqual(stored);
      expect(stored).toMatchObject({
        id: identity.requestId,
        sessionId: identity.sessionId,
        createdAt,
      });
      expect(stored?.answer).toContain(answer.observations);
      await expect(resume()).rejects.toThrow();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(onRetentionCandidate).toHaveBeenCalledTimes(1);
      expect(f.search).not.toHaveBeenCalled();
      expect(
        (await coldDatabase.execute('SELECT id FROM conversation_requests'))
          .rows,
      ).toEqual([{ id: identity.requestId }]);
      if (mode === 'unrelated entry') {
        expect(stored?.possibilityOriginal).toBeUndefined();
        expect(stored?.possibilityOverviewOriginal).toBeUndefined();
        return;
      }
      expect(stored?.entryIntent).toBe('possibilities');
      expect(stored?.possibilityOriginal).toMatchObject({ version: 1 });
      // A new protected reading owner must be able to render the committed
      // original with no live receipt stamp or second provider invocation.
      after.close();
      after = openSqliteTestDatabase(path);
      const database = guardedNativeDatabase(after.database);
      const owner = new AbortController();
      try {
        const detail = await readOverviewPossibilitySelection({
          database,
          activeLease: {
            id: identity.sessionId,
            version: identity.sessionVersion,
          },
          stamp: undefined,
          signal: owner.signal,
          isCurrentDatabase: value => value === database,
          retireSelection: jest.fn(),
          overviewContinuity: { owns: value => value === database },
        });
        expect(detail?.possibilityOriginalCurrent?.()).toBe(true);
        expect(detail?.conversationPossibility?.sections[0]?.content).toBe(
          answer.observations,
        );
      } finally {
        owner.abort();
      }
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      AppState.currentState = phase;
      after?.close();
      if (!beforeClosed) before.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
