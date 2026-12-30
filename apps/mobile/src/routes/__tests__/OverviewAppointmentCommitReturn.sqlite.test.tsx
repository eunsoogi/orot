import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
} from '@orot/storage';
import { AppState, type AppStateStatus } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  createAppointmentReminderRuntime,
  defaultReminderAppointmentLoader,
} from '../../appointmentReminders/AppointmentReminderContext';
import { withAppointmentChangeEvents } from '../../appointments/appointmentChangeEvents';
import { useAppOverviewData } from '../useAppOverviewData';

jest.mock(
  '../../appointmentReminders/appointmentReminderDefaultLoader',
  () => ({
    defaultReminderAppointmentLoader: jest.fn(),
  }),
);

test('a commit keeps the shown next visit until the read after it answers', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(connection.database);
    const repository = withAppointmentChangeEvents(
      createAppointmentRepository(
        createRecordRepository(connection.database),
        connection.database,
      ),
    );
    const record = await repository.create({
      effectiveAt: new Date(Date.now() + 360_000).toISOString(),
      clinicLabel: 'Synthetic first clinic',
    });
    let held = Promise.resolve();
    const read = jest.fn(async () => {
      await held;
      return repository;
    });
    jest.mocked(defaultReminderAppointmentLoader).mockImplementation(read);
    const runtime = createAppointmentReminderRuntime(
      defaultReminderAppointmentLoader,
    );
    const loadRecordings = async () => [];
    const view = await renderHook(() =>
      useAppOverviewData(runtime.load, loadRecordings, true, false, false),
    );
    const label = () => view.result.current.nextAppointment?.clinicLabel;
    try {
      await waitFor(() => expect(label()).toBe('Synthetic first clinic'));
      for (const [change, before, after] of [
        [
          () =>
            repository.update(record.id, {
              clinicLabel: 'Synthetic updated clinic',
            }),
          'Synthetic first clinic',
          'Synthetic updated clinic',
        ],
        [
          () => repository.cancel(record.id),
          'Synthetic updated clinic',
          undefined,
        ],
      ] as const) {
        let release!: () => void;
        held = new Promise<void>(resolve => {
          release = resolve;
        });
        await act(async () => {
          await change();
        });
        expect(label()).toBe(before);
        expect(view.result.current.appointmentState).toBe('ready');
        await act(async () => release());
        await waitFor(() => expect(label()).toBe(after));
      }
    } finally {
      await view.unmount();
    }
  } finally {
    connection.close();
  }
});

test('settled next visit does not query SQLite on return and honors a signalled sibling commit', async () => {
  const reader = openOpSqliteFileQueue();
  const previousPhase = AppState.currentState;
  const listeners = new Set<(phase: AppStateStatus) => void>();
  const app = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, listener) => {
      if (event === 'change') listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  const phase = (state: AppStateStatus) => {
    AppState.currentState = state;
    for (const listener of [...listeners]) listener(state);
  };
  AppState.currentState = 'active';
  try {
    await prepareBorrowedDatabase(reader.database);
    const writer = openSqliteTestDatabase(reader.filename);
    try {
      const source = withAppointmentChangeEvents(
        createAppointmentRepository(
          createRecordRepository(writer.database),
          writer.database,
        ),
      );
      const record = await source.create({
        effectiveAt: new Date(Date.now() + 360_000).toISOString(),
        clinicLabel: 'Synthetic first clinic',
      });
      const repository = createAppointmentRepository(
        createRecordRepository(reader.database),
        reader.database,
      );
      jest
        .mocked(defaultReminderAppointmentLoader)
        .mockResolvedValue(repository);
      const runtime = createAppointmentReminderRuntime(
        defaultReminderAppointmentLoader,
      );
      const loadRecordings = async () => [];
      const submit = jest.fn();
      reader.observeSubmit(submit);
      const view = await renderHook(
        ({ visible }: { visible: boolean }) =>
          useAppOverviewData(
            runtime.load,
            loadRecordings,
            visible,
            false,
            false,
          ),
        { initialProps: { visible: true } },
      );
      try {
        await waitFor(() =>
          expect(view.result.current.nextAppointment?.id).toBe(record.id),
        );
        expect(submit).toHaveBeenCalled();
        submit.mockClear();

        await view.rerender({ visible: false });
        await view.rerender({ visible: true });
        for (const covered of ['inactive', 'background'] as const) {
          await act(async () => phase(covered));
          await act(async () => phase('active'));
          expect(view.result.current.nextAppointment?.clinicLabel).toBe(
            'Synthetic first clinic',
          );
        }
        expect(submit).not.toHaveBeenCalled();

        await view.rerender({ visible: false });
        await act(async () => {
          await source.update(record.id, {
            clinicLabel: 'Synthetic updated clinic',
          });
        });
        expect(view.result.current.nextAppointment).toBeNull();
        expect(submit).not.toHaveBeenCalled();

        await view.rerender({ visible: true });
        await waitFor(() =>
          expect(view.result.current.nextAppointment?.clinicLabel).toBe(
            'Synthetic updated clinic',
          ),
        );
        expect(submit).toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      writer.close();
    }
  } finally {
    app.mockRestore();
    AppState.currentState = previousPhase;
    await reader.close();
  }
});
