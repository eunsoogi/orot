import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  createAppointmentRepository,
  createRecordRepository,
} from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { readUnfinishedClear } from '../clearMarker';
import { resumeLocalDataClear } from '../resumeLocalDataClear';
import { withSeededLocalData } from '../testSupport/localDataClearFixture';

const removeFiles = async () => [];
const visit = { appointmentId: 'synthetic-visit', leadMinutes: 60 };

test.each(['read', 'authorization', 'schedule'] as const)(
  'a held %s for a newer visit cannot replace a more recent choice after startup',
  held =>
    withSeededLocalData(async fixture => {
      const device = fixture.notifications;
      Object.assign(device, { scheduled: visit, selection: visit });
      device.failing.add('visit');
      await removeAllLocalDataWithMemory({ removeFiles });
      device.failing.clear();
      const appointments = createAppointmentRepository(
        createRecordRepository(fixture.database),
        fixture.database,
      );
      const first = await appointments.create({
        clinicLabel: 'synthetic first visit',
        effectiveAt: '2099-06-02T09:30:00.000Z',
      });
      const second = await appointments.create({
        clinicLabel: 'synthetic second visit',
        effectiveAt: '2099-06-03T09:30:00.000Z',
      });
      const choice = { appointmentId: first.id, leadMinutes: 60 };
      const latest = { appointmentId: second.id, leadMinutes: 60 };
      device.selection = choice;
      fixture.reopen();
      const entered = deferred();
      const answer = deferred<string>();
      if (held === 'read')
        device.readSelection.mockImplementationOnce(async () => {
          entered.resolve();
          await answer.promise;
          return choice;
        });
      else if (held === 'authorization')
        device.authorizationStatus.mockImplementationOnce(async () => {
          entered.resolve();
          return answer.promise;
        });
      else
        device.replace.mockImplementationOnce(async () => {
          // The native request has been dispatched; hold only its settlement.
          entered.resolve();
          await answer.promise;
        });
      jest.useFakeTimers();
      try {
        let settled = false;
        const opening = resumeLocalDataClear(fixture.database).then(() => {
          settled = true;
        });
        await entered.promise;
        await jest.advanceTimersByTimeAsync(5000);
        const bounded = settled;
        if (bounded)
          expect(await readUnfinishedClear(fixture.database)).toEqual({
            files: [],
            compact: false,
            notices: ['visit'],
          });
        device.selection = latest;
        await device.replace(latest);
        answer.resolve('authorized');
        await opening;
        await jest.advanceTimersByTimeAsync(0);
        expect(device.selection).toEqual(latest);
        expect(device.scheduled).toMatchObject(latest);
        expect(bounded).toBe(true);
        expect(await readUnfinishedClear(fixture.database)).toEqual({
          files: [],
          compact: false,
          notices: ['visit'],
        });
        jest.useRealTimers();
        fixture.reopen();
        await resumeLocalDataClear(fixture.database);
        expect(device.selection).toEqual(latest);
        expect(device.scheduled).toMatchObject(latest);
        expect(await readUnfinishedClear(fixture.database)).toBeUndefined();
      } finally {
        jest.useRealTimers();
        answer.resolve('authorized');
      }
    }),
);
