import { createManualHistoryRepository } from '@orot/storage';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  artifactId,
  questionText,
} from '../../../memory/testSupport/savedVisitQuestionFixture';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  runVisitLinkWorkflow,
  visitLinkToolId,
} from '../testSupport/visitQuestionsLinkWorkflowFixture';

let mockOpenStorage: ReturnType<typeof createConversationArtifactStorage>;
jest.mock('../../../memory/openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: jest.fn(async () => mockOpenStorage),
}));

const setStorage = (
  storage: ReturnType<typeof createConversationArtifactStorage>,
) => {
  mockOpenStorage = storage;
};

test.each([true, false])(
  'enabled Visit link terminal saves and reopens (remote %s)',
  async remote => {
    const r = await runVisitLinkWorkflow(setStorage, { enabled: true, remote });
    try {
      expect(r.confirmHistorySave).not.toHaveBeenCalled();
      expect(r.generate).toHaveBeenCalledTimes(1);
      expect(r.outcome).toMatchObject({ status: 'result' });
      expect(r.mutation.memorySaved()).toBe('generated-report');
      expect(await r.storage.listSavedGeneratedReportReferences()).toEqual([
        expect.objectContaining({ artifactId, reportKind: 'visit_questions' }),
      ]);
      expect(
        await r.storage.readSavedVisitQuestionReference(artifactId, () => true),
      ).toEqual([expect.objectContaining({ id: 'generated', questionText })]);
      expect(await createManualHistoryRepository(r.database).list()).toEqual(
        [],
      );
    } finally {
      r.base.close();
    }
  },
);

test('disabled permissions do not advertise or commit Visit link', async () => {
  for (const options of [
    { enabled: false },
    { enabled: false, remote: true },
  ]) {
    const r = await runVisitLinkWorkflow(setStorage, options);
    try {
      expect(r.actions.some(a => a.id === visitLinkToolId)).toBe(false);
      expect(r.mutation.memorySaved()).not.toBe('generated-report');
      expect(await r.storage.listSavedGeneratedReportReferences()).toEqual([]);
    } finally {
      r.base.close();
    }
  }
});

test('workflow fails closed on Keychain race and post-readback protection race', async () => {
  const updated = JSON.stringify({ ...appointment, notes: '경합 수정' });
  let edited = false;
  const r1 = await runVisitLinkWorkflow(setStorage, {
    beforeKeychainRead: async db => {
      if (edited) return;
      edited = true;
      await db.execute(
        'UPDATE appointments SET payload_json = ? WHERE id = ?',
        [updated, appointment.id],
      );
    },
  });
  try {
    expect(r1.mutation.memorySaved()).not.toBe('generated-report');
    expect(await r1.storage.listSavedGeneratedReportReferences()).toEqual([]);
    const row = (
      await r1.database.execute(
        'SELECT payload_json FROM appointments WHERE id = ?',
        [appointment.id],
      )
    ).rows[0];
    expect(row?.payload_json).toBe(updated);
  } finally {
    r1.base.close();
  }

  const r2 = await runVisitLinkWorkflow(setStorage, {
    confirmProtected: async (db, calls) => {
      if (calls === 3) {
        await db.execute(
          'UPDATE appointments SET payload_json = ? WHERE id = ?',
          [
            JSON.stringify({ ...appointment, notes: '사후 수정' }),
            appointment.id,
          ],
        );
      }
      return true;
    },
  });
  try {
    expect(r2.mutation.memorySaved()).not.toBe('generated-report');
  } finally {
    r2.base.close();
  }
});
