// First: it replaces native modules before anything loads them.
import { continuesAfterRecordChange } from '../testSupport/recordChangeSuite';
import {
  addWeight,
  importRestingHeartRate,
} from '../testSupport/healthLookupRecords';

// The lookup reads one kind of heart rate. The added record is another number.
continuesAfterRecordChange({
  lookup: { topic: 'measurements', heartRate: 'resting_heart_rate' },
  found: importRestingHeartRate('first', 11, 60),
  changes: {
    added: addWeight('weight'),
    async deleted(app) {
      await addWeight('weight')(app);
      const { rows } = await app.db.execute(
        "SELECT id FROM health_observations WHERE json_extract(payload_json, '$.concept') = 'body_mass'",
      );
      expect(rows).toHaveLength(1);
      await app.repository.delete('health_observation', String(rows[0]!.id));
    },
  },
});
