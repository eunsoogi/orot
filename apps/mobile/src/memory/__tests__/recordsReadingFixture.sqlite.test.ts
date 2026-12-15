import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  readingLong,
  readingMemories,
  seedRecordsReading,
} from '../../../e2e/recordsReadingFixture';

test('synthetic reader fixture creates an admitted saved summary and two distinct memory bodies', async () => {
  const f = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(f.database);
    await seedRecordsReading(f.database);
    await seedRecordsReading(f.database);
    const storage = createConversationArtifactStorage(f.database);
    const rows = await storage.listSavedGeneratedReportReferences();
    expect(rows).toEqual([
      expect.objectContaining({
        artifactId: 'reading-summary-turn',
        reportKind: 'health_summary',
      }),
    ]);
    const detail = await storage.readSavedHealthSummaryReference(
      'reading-summary-turn',
      () => true,
    );
    expect(detail).not.toBeNull();
    expect(JSON.stringify(detail)).toContain('Synthetic summary ending.');
    expect(readingMemories[0]?.text).toBe('Synthetic short memory.');
    expect(readingLong).toContain('Synthetic memory passage 18.');
  } finally {
    f.close();
  }
});
