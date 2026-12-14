import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { listRecentMaterial } from '../catalog';
import { recentRemovalSelection } from '../catalogRowOwner';
import { protectedConversationCatalogRemoval } from '../protectedConversationCatalogRemoval';
import {
  bindRecentSummaryTap,
  reopenCertifiedRecentSummary,
} from '../recentSummaryTap';
import { stampRecentVisitRows } from '../recentVisitStamp';

jest.mock('../../encounterReview/localEncounterProtection');

test.each([
  'commit',
  'generation',
  'policy',
  'partial',
  'foreign',
  'lock',
  'membership',
])(
  'Recent Visit requires the original group and current protection at confirmation: %s',
  async outcome => {
    const f = await setup();
    let live = true;
    let unlocked = true;
    jest
      .mocked(bindLocalProtectedDataGeneration)
      .mockReturnValue(async () => unlocked);
    try {
      for (const id of ['target', 'peer']) {
        await f.db.execute(
          'INSERT INTO visit_questions(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
          [id, date, date, date, JSON.stringify({ id, appointmentId: id })],
        );
      }
      const quarantine = () =>
        f.db.execute(
          "INSERT INTO visit_period_policy(question_id,revision,status) VALUES ('peer','revision','quarantined')",
        );
      if (outcome === 'partial' || outcome === 'policy') {
        await f.db.execute(
          'CREATE TABLE visit_period_policy(question_id TEXT, revision TEXT, status TEXT)',
        );
        await f.db.execute(
          "UPDATE visit_questions SET payload_json=json_set(payload_json,'$.appointmentId','target') WHERE id='peer'",
        );
        if (outcome === 'partial') await quarantine();
      }
      const row = (await listRecentMaterial(f.db)).find(
        item => item.key === 'visit:target',
      );
      if (row?.origin !== 'visit') throw Error('Missing Visit');
      await stampRecentVisitRows(f.db, [row]);
      bindRecentSummaryTap(row, { database: f.db, isCurrent: () => live });
      expect(recentRemovalSelection(row)).toBeUndefined();
      const selected = await reopenCertifiedRecentSummary(row, () => true);
      if (!selected) throw Error('Missing selection');
      const proof = recentRemovalSelection(selected);
      if (outcome === 'partial') {
        expect(proof).toBeUndefined();
        return;
      }
      expect(proof?.version).toBeTruthy();
      const remove = await protectedConversationCatalogRemoval(
        f.db,
        db => db === f.db,
      )(
        Object.assign(selected, { removalVersion: proof!.version }),
        new AbortController().signal,
        () => live,
      );
      expect(remove).toBeDefined();
      if (outcome === 'policy') await quarantine();
      if (outcome === 'generation')
        await f.db.execute(
          'UPDATE conversation_artifact_generation SET generation=generation+1',
        );
      if (outcome === 'membership')
        await f.db.execute(
          "UPDATE visit_question_revisions SET revision=revision+1 WHERE question_id='target'",
        );
      if (outcome === 'foreign') live = false;
      if (outcome === 'lock') unlocked = false;
      expect(await remove?.()).toBe(outcome === 'commit');
      expect(
        (
          await f.db.execute('SELECT id FROM visit_questions ORDER BY id')
        ).rows.map(r => r.id),
      ).toEqual(outcome === 'commit' ? ['peer'] : ['peer', 'target']);
    } finally {
      f.close();
      jest.resetAllMocks();
    }
  },
);
