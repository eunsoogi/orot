import { assertWritableRecordKind } from '../../../../../packages/storage/src/recordPersistence';

test('the rows of a transcript cannot be edited', () => {
  expect(() => assertWritableRecordKind('transcript_segment')).toThrow();
});
