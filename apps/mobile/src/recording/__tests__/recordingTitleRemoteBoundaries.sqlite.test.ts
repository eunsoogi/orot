import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { source } from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import { subscribeRecordingTitleCommitted } from '../recordingTitleCommit';
import { createRecordingTitleGeneration } from '../recordingTitleGeneration';
import {
  buildRemoteTitleResolution,
  seedRecordingTitleDatabase,
} from '../testSupport/recordingTitleSqliteFixture';

test.each([
  'missing-consent',
  'consent-denied',
  'revoked-in-flight',
  'revoked-before-save',
  'selection-changed-before-save',
  'transcript-edited-during-consent',
  'transcript-edited-before-save',
  'source-deleted',
  'over-6000-bytes',
] as const)(
  'remote recording title blocks unauthorized or stale state: %s',
  async scenario => {
    const committed = jest.fn();
    const unsubscribe = subscribeRecordingTitleCommitted(committed);
    const { connection, repo, rows } = await seedRecordingTitleDatabase();
    try {
      if (scenario === 'over-6000-bytes') {
        await repo.transcripts.correct(
          rows[0]!.id,
          '가'.repeat(2100),
          '2026-10-05T10:00:30.000Z',
        );
      }
      let selectionCurrent = true;
      let onSelectionChange: (() => void) | undefined;
      let consentCurrent = true;
      const invalidationListeners = new Set<() => void>();
      const revokeConsent = () => {
        consentCurrent = false;
        invalidationListeners.forEach(listener => listener());
      };
      const consent: ExecutionConsentPort | undefined =
        scenario === 'missing-consent'
          ? undefined
          : {
              authorize: jest.fn(async () => {
                if (scenario === 'consent-denied') return 'renewal_required';
                if (scenario === 'transcript-edited-during-consent') {
                  await repo.transcripts.correct(
                    rows[3]!.id,
                    'Edited during consent',
                    '2026-10-05T10:01:00.000Z',
                  );
                }
                return 'authorized';
              }),
              isAuthorizationCurrent: () => consentCurrent,
              subscribeAuthorizationInvalidation: (_request, listener) => {
                invalidationListeners.add(listener);
                return () => {
                  invalidationListeners.delete(listener);
                };
              },
            };
      const generate = jest.fn(async (_request: LanguageModelRequest) => {
        if (scenario === 'revoked-in-flight') revokeConsent();
        return providerSuccess({
          text: JSON.stringify({ title: '차단되어야 할 제목' }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      });
      const resolution = buildRemoteTitleResolution(
        'openai',
        'gpt-5.4-mini',
        'OpenAI',
        generate,
      );
      const start = createRecordingTitleGeneration({
        readSelection: async () => ({
          providerId: 'openai',
          modelId: 'gpt-5.4-mini',
        }),
        watchSelection: () => ({
          isCurrent: () => selectionCurrent,
          subscribe: listener => {
            onSelectionChange = listener;
            return () => {
              onSelectionChange = undefined;
            };
          },
        }),
        storage: async () => ({
          openLocalAgentMemoryDatabase: async () => connection.database,
          isCurrentLocalAgentMemoryDatabase: db => db === connection.database,
        }),
        resolve: async () => resolution,
      });
      const proposal = await start(
        source.id,
        new AbortController().signal,
        () => true,
        true,
        consent,
      );
      if (
        scenario === 'missing-consent' ||
        scenario === 'consent-denied' ||
        scenario === 'transcript-edited-during-consent' ||
        scenario === 'over-6000-bytes'
      ) {
        expect(proposal).toBeUndefined();
        expect(generate).not.toHaveBeenCalled();
      } else if (scenario === 'revoked-in-flight') {
        expect(proposal).toBeUndefined();
      } else {
        expect(proposal?.title).toBe('차단되어야 할 제목');
        if (scenario === 'revoked-before-save') revokeConsent();
        if (scenario === 'selection-changed-before-save') {
          selectionCurrent = false;
          onSelectionChange?.();
        }
        if (scenario === 'transcript-edited-before-save') {
          await repo.transcripts.correct(
            rows[3]!.id,
            'Edited before save',
            '2026-10-05T10:02:00.000Z',
          );
        }
        if (scenario === 'source-deleted') {
          await repo.delete('source_record', source.id);
        }
        expect(await proposal?.save()).toBe(false);
      }
      expect(committed).not.toHaveBeenCalled();
      if (scenario !== 'source-deleted') {
        expect((await repo.get('source_record', source.id))?.title).toBe(
          source.title,
        );
      }
    } finally {
      unsubscribe();
      connection.close();
    }
  },
);
