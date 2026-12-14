import { subscribeLocalSourceDeletion } from '../../storage/localDataClearEvents';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { deleteSavedTreatment } from '../treatmentSavedLibrary';

test('deleting a saved treatment explanation notifies projection subscribers only after commit', async () => {
  const f = await setup();
  const notified: Array<string | undefined> = [];
  const unsubscribe = subscribeLocalSourceDeletion(source => {
    notified.push(source);
  });
  try {
    await f.storage.append({
      id: 'treatment-target',
      sessionId: 'selected',
      createdAt: date,
      question: 'Synthetic treatment question',
      answer: 'Synthetic treatment answer',
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      status: 'complete',
      treatmentContext: {
        version: 1,
        clinicianPlans: { status: 'unavailable' },
        conditions: [],
        publicEvidence: [],
        missingContext: ['Date'],
        conflicts: [],
      },
      sources: [],
      citations: [],
    });

    await expect(
      deleteSavedTreatment(
        f.db,
        {
          id: 'treatment-target',
          sessionId: 'selected',
          createdAt: date,
        },
        { id: 'selected', version: 99 },
      ),
    ).rejects.toThrow('Treatment output is unavailable.');
    expect(notified).toEqual([]);

    await deleteSavedTreatment(
      f.db,
      {
        id: 'treatment-target',
        sessionId: 'selected',
        createdAt: date,
      },
      { id: 'selected', version: 0 },
    );
    expect(notified).toEqual(['local']);
    expect(
      (
        await f.db.execute(
          "SELECT id FROM conversation_deleted_artifacts WHERE id='treatment-target'",
        )
      ).rows,
    ).toEqual([{ id: 'treatment-target' }]);
  } finally {
    unsubscribe();
    f.close();
  }
});
