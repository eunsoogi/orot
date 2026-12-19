import '../../../../test-support/mocks/conversationExecution';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { AppState } from 'react-native';
import { installProtection } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { resumeColdRagConversation } from '../resumeColdRagConversation';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import {
  createdAt,
  identity,
  pauseColdNativeReport,
} from '../testSupport/pausedColdNativeReportFixture';

declare const process: {
  readonly env: Readonly<Record<string, string | undefined>>;
};

afterEach(() => jest.restoreAllMocks());
test.each([
  'continue',
  'decline',
  'old capful',
  'foreign account',
  'replacement during claim',
  'revoked source',
] as const)(
  'exact app cold Disease recipe %s (rebuilt production factory)',
  async mode => {
    const useFile = process.env.OROT_COLD_REPORT_FILE_BACKED === '1';
    const directory = useFile
      ? mkdtempSync(join(tmpdir(), 'orot-synthetic-report-cold-'))
      : undefined;
    const path = directory ? join(directory, 'retained.sqlite') : ':memory:';
    let connection: ReturnType<typeof openSqliteTestDatabase> | undefined;
    let seedClosed = false;
    const seed = await healthContextFixture(
      undefined,
      path,
      undefined,
      0,
      undefined,
      openSqliteTestDatabase,
    );
    let database = seed.database;
    let read = seed.read;
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    try {
      const paused = await pauseColdNativeReport(
        seed,
        () => read,
        mode === 'old capful',
      );
      const { f, nativeCalls, chosen, provider, option } = paused;
      let { storage } = paused;
      if (useFile) {
        seed.close();
        seedClosed = true;
        connection = openSqliteTestDatabase(path);
        database = connection.database;
        read = createHealthContextReader(database);
        storage = createConversationArtifactStorage(database);
      }
      const descriptor =
        await createConversationColdResumeStorage(database).open(identity);
      expect(descriptor).toBeDefined();
      const journal = (
        await database.execute(
          'SELECT status,input FROM conversation_operation_journal WHERE operation_id LIKE ?',
          ['%:call-%'],
        )
      ).rows;
      expect(journal).toHaveLength(1);
      expect(journal[0]?.status).toBe('ready');
      expect(
        JSON.parse(String(journal[0]?.input)).request.maxOutputTokens,
      ).toBe(mode === 'old capful' ? 768 : undefined);
      if (mode === 'foreign account')
        f.dependencies.selectedAi.mockResolvedValue({
          ...chosen,
          recipient: 'different-account',
        });
      if (mode === 'replacement during claim') {
        const replacement = { ...provider };
        f.dependencies.selectedAi
          .mockImplementationOnce(async () => chosen)
          .mockResolvedValue({
            ...chosen,
            provider: replacement,
            option: { ...option, provider: replacement },
          });
      }
      if (mode === 'revoked source')
        await createRecordRepository(database).delete(
          'health_observation',
          seed.inside.id,
        );
      f.authorize
        .mockClear()
        .mockResolvedValue(
          mode === 'decline' ? 'renewal_required' : 'authorized',
        );
      const retention = createConversationTurnRetention({
        storage,
        sessionId: identity.sessionId,
        turnId: identity.requestId,
        sessionVersion: identity.sessionVersion,
        createdAt,
        restored: true,
      });
      const save = jest.fn(retention.save);
      const resume = () =>
        resumeColdRagConversation({
          database,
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
            onRetentionCandidate: save,
          },
        });
      if (
        mode === 'foreign account' ||
        mode === 'revoked source' ||
        mode === 'replacement during claim'
      ) {
        await expect(resume()).rejects.toThrow();
        expect(nativeCalls).toHaveLength(0);
        expect(save).not.toHaveBeenCalled();
        return;
      }
      const result = await resume();
      if (mode === 'decline') {
        expect(result).toMatchObject({
          status: 'completed',
          outcome: { status: 'failure', kind: 'consent_required' },
        });
        expect(nativeCalls).toHaveLength(0);
        expect(save).not.toHaveBeenCalled();
        return;
      }
      expect(result).toMatchObject({
        status: 'completed',
        outcome: { status: 'answer' },
      });
      expect(nativeCalls).toHaveLength(1);
      expect(nativeCalls[0]?.maxOutputTokens).toBe(
        mode === 'old capful' ? 768 : undefined,
      );
      expect(save).toHaveBeenCalledTimes(1);
      expect(f.authorize).toHaveBeenCalledTimes(1);
      await expect(resume()).rejects.toThrow();
      expect(nativeCalls).toHaveLength(1);
    } finally {
      AppState.currentState = prior;
      connection?.close();
      if (!seedClosed) seed.close();
      if (directory) rmSync(directory, { recursive: true, force: true });
    }
  },
);
