// First: it replaces native modules before anything loads them.
import { continuesAfterRecordChange } from '../testSupport/recordChangeSuite';
import {
  addWeight,
  importRestingHeartRate,
} from '../testSupport/healthLookupRecords';

// The general report leaves out the resting heart rate that Apple Health
// calculates, so an import of one does not change what the lookup read.
continuesAfterRecordChange({
  lookup: { topic: 'measurements' },
  found: addWeight('weight'),
  changes: {
    added: importRestingHeartRate('first', 11, 60),
    async deleted(app) {
      await importRestingHeartRate('first', 11, 60)(app);
      const { rows } = await app.db.execute(
        "SELECT id FROM health_observations WHERE json_extract(payload_json, '$.concept') = 'resting_heart_rate'",
      );
      expect(rows).toHaveLength(1);
      await app.repository.delete('health_observation', String(rows[0]!.id));
    },
  },
});
