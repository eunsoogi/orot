import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { TreatmentExplanationRequest } from '../interfaces';
import { produceTreatmentRequest } from '../treatmentRequestProducer';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';

test('withholds a follow-up when the retained session is deleted during verification', async () => {
  const db = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(db.database);
    const store = createConversationArtifactStorage(db.database);
    await store.createSession('session', await store.currentGeneration());
    const request = {
      context: {
        version: 1,
        conditions: [],
        clinicianPlans: { status: 'unavailable' },
        publicEvidence: [],
        missingContext: [],
        conflicts: [],
      },
      sources: [],
      revalidateEvidence: async () => true,
    } as unknown as TreatmentExplanationRequest;
    const signal = new AbortController().signal;
    expect(
      await produceTreatmentRequest(
        db.database,
        { kind: 'request', selection: { kind: 'general_options' } },
        request,
        signal,
        [],
        {
          id: 'first',
          sessionId: 'session',
          createdAt: '2026-10-05T00:00:00.000Z',
          question: 'Synthetic',
          expectedSessionVersion: 0,
        },
      ),
    ).toMatchObject({ status: 'validated' });
    const artifact = await store.read('first');
    expect((await store.readTaskCards('session', 0))[0]?.task).toMatchObject({
      artifactRevision: fingerprint(artifact),
    });
    expect(
      await produceTreatmentRequest(
        db.database,
        {
          kind: 'reopen',
          artifactId: 'first',
          expectedArtifactRevision: fingerprint(artifact),
        },
        request,
        signal,
        [],
      ),
    ).toMatchObject({ status: 'validated' });
    expect(
      await produceTreatmentRequest(
        db.database,
        {
          kind: 'reopen',
          artifactId: 'first',
          expectedArtifactRevision: 'wrong',
        },
        request,
        signal,
        [],
      ),
    ).toEqual({ status: 'withheld', reason: 'unsupported' });
    const cancelled = new AbortController();
    expect(
      await produceTreatmentRequest(
        db.database,
        {
          kind: 'follow_up',
          artifactId: 'first',
          selection: { kind: 'general_options' },
        },
        {
          ...request,
          revalidateEvidence: async () => {
            cancelled.abort();
            return true;
          },
        },
        cancelled.signal,
        [],
      ),
    ).toEqual({ status: 'withheld', reason: 'cancelled' });
    let removed = false;
    const duringVerification = {
      ...request,
      revalidateEvidence: async () => {
        if (!removed) {
          removed = true;
          await store.removeOwnedSession('session', 0);
        }
        return true;
      },
    };
    expect(
      await produceTreatmentRequest(
        db.database,
        {
          kind: 'follow_up',
          artifactId: 'first',
          selection: { kind: 'general_options' },
        },
        duringVerification,
        signal,
        [],
      ),
    ).toEqual({ status: 'withheld', reason: 'unsupported' });
    expect(removed).toBe(true);
  } finally {
    db.close();
  }
});
