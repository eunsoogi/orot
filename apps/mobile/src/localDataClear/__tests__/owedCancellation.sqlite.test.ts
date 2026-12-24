import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  createAppointmentRepository,
  createRecordRepository,
} from '@orot/storage';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { readUnfinishedClear } from '../clearMarker';
import { resumeLocalDataClear } from '../resumeLocalDataClear';
import {
  readCommitted,
  withSeededLocalData,
} from '../testSupport/localDataClearFixture';

const removeFiles = async () => [];
const visit = { appointmentId: 'synthetic-visit', leadMinutes: 60 };

test.each([
  ['visit', { scheduled: visit }],
  ['reply', { replies: ['synthetic-reply'] }],
] as const)(
  'a %s notification that cannot be cancelled is cancelled at a later start',
  (kind, kept) =>
    withSeededLocalData(async fixture => {
      const device = fixture.notifications;
      Object.assign(device, {
        scheduled: visit,
        selection: visit,
        replies: ['synthetic-reply'],
      });
      device.failing.add(kind);
      await expect(
        removeAllLocalDataWithMemory({ removeFiles }),
      ).resolves.toEqual({ files: 'pending' });
      expect(device).toMatchObject({
        scheduled: null,
        replies: [],
        ...kept,
      });

      // What stays on disk says nothing about the visit or conversation.
      const owed = { files: [], compact: false, notices: [kind] };
      const committed = () =>
        readCommitted(fixture.filename, readUnfinishedClear);
      expect(await committed()).toEqual(owed);

      const attempts = kind === 'visit' ? device.replace : device.removeReplies;
      for (let start = 0; start < 2; start++) {
        fixture.reopen();
        attempts.mockClear();
        await resumeLocalDataClear(fixture.database);
        expect(attempts).toHaveBeenCalled();
        expect(device).toMatchObject(kept);
        expect(await committed()).toEqual(owed);
      }

      device.failing.clear();
      fixture.reopen();
      await resumeLocalDataClear(fixture.database);
      expect(device).toMatchObject({
        scheduled: null,
        selection: null,
        replies: [],
      });
      expect(await committed()).toBeUndefined();

      // Nothing is owed any more, so an ordinary start leaves them alone.
      fixture.reopen();
      attempts.mockClear();
      await resumeLocalDataClear(fixture.database);
      expect(attempts).not.toHaveBeenCalled();
    }),
);

test('a reminder chosen for a new visit survives the later cancellation', () =>
  withSeededLocalData(async fixture => {
    const device = fixture.notifications;
    Object.assign(device, { scheduled: visit, selection: visit });
    device.failing.add('visit');
    await removeAllLocalDataWithMemory({ removeFiles });
    device.failing.clear();

    const added = await createAppointmentRepository(
      createRecordRepository(fixture.database),
      fixture.database,
    ).create({
      clinicLabel: 'synthetic new visit',
      effectiveAt: '2099-06-02T09:30:00.000Z',
    });
    const chosen = { appointmentId: added.id, leadMinutes: 60 };
    device.selection = chosen;

    fixture.reopen();
    await resumeLocalDataClear(fixture.database);
    expect(device.selection).toEqual(chosen);
    expect(device.scheduled).toMatchObject(chosen);
    expect(await readUnfinishedClear(fixture.database)).toBeUndefined();
  }));
