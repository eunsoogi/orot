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
  changes: { added: importRestingHeartRate('first', 11, 60) },
});
