import '../../../test-support/mocks/deviceKeychain';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import type { SqlDatabase } from '@orot/storage';
import { calendarFixture } from '../../aiFeatures/integration/testSupport/dailyReportCalendarTestFixture';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { savedVisitQuestionFixture } from '../../memory/testSupport/savedVisitQuestionFixture';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { seedCalendarDailyReport } from '../../storage/testSupport/calendarDailyReportSeed';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { generatedMaterialSelection } from '../generatedMaterialSelection';
import { displayedVisitQuestionsBookmarkTarget } from '../visitQuestionsBookmarkTarget';

let mockCalendar: ReturnType<typeof calendarFixture> | undefined;
jest.mock('../../calendar/calendarBridge', () => ({
  createCalendarBridge: () => mockCalendar!.bridge,
}));
jest.mock('../conversationRecordingPickerPage', () => ({
  currentRecordingProtection: async () => true,
}));

const current = () => true;
const lease = { id: 'selected', version: 0 };

/** One bookmarked report of each attachable kind that cites a record. */
const reports: Record<
  string,
  () => Promise<{
    database: SqlDatabase;
    remove(): Promise<unknown>;
    close(): void;
  }>
> = {
  async daily() {
    mockCalendar = calendarFixture();
    const { database, close } = openSqliteTestDatabase(':memory:');
    await prepareBorrowedDatabase(database);
    const { repository } = await seedCalendarDailyReport(database);
    return {
      database,
      remove: () =>
        repository.delete('health_observation', 'synthetic-observation'),
      close,
    };
  },
  async health_summary() {
    const f = await setup();
    const { id, providerId, modelId } = f.saved;
    await f.summaryStorage.append(f.saved);
    // The fixture cites a period; bind the record itself as well.
    await f.db.execute(
      "INSERT OR IGNORE INTO symptom_summary_sources VALUES (?, 'health_observation', ?)",
      [id, f.inside.id],
    );
    await f.save('summary-turn', {
      providerId,
      modelId,
      healthSummary: { summaryId: id, window },
    });
    await f.storage.bookmarkHealthSummary({
      artifactId: 'summary-turn',
      lease,
      current,
    });
    return {
      database: f.db,
      remove: () => f.repository.delete('health_observation', f.inside.id),
      close: f.close,
    };
  },
  async visit_questions() {
    const f = await savedVisitQuestionFixture();
    await f.storage.bookmarkVisitQuestions({
      artifactId: f.value.id,
      displayed: displayedVisitQuestionsBookmarkTarget(f.message)!,
      lease,
      current,
    });
    return {
      database: f.db,
      remove: () => f.repository.delete('appointment', appointment.id),
      close: f.close,
    };
  },
};

test.each(Object.keys(reports))(
  'a kept %s report cannot be attached to a question after its record is deleted',
  async kind => {
    const { database, remove, close } = await reports[kind]!();
    try {
      const guarded = guardedNativeDatabase(database);
      const offered = async () => {
        const catalog = await generatedMaterialSelection(guarded, current);
        const row = catalog?.rows.find(entry => entry.kind === kind);
        return row && catalog?.pick(row);
      };
      const picked = await offered();
      expect((await picked?.read?.())?.content).toBeTruthy();
      await remove();
      // The pick made before the deletion sends nothing any more.
      expect(await picked?.recheck()).toBe(false);
      expect(await picked?.read?.()).toBeUndefined();
      expect(await offered()).toBeUndefined();
      // Its saved link stays for display.
      expect(
        await createConversationArtifactStorage(
          database,
        ).listSavedGeneratedReportReferences(),
      ).toHaveLength(1);
    } finally {
      close();
    }
  },
);
