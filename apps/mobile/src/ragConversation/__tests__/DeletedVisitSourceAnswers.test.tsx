import { fireEvent, render, screen } from '@testing-library/react-native';
import { ManualVisitRecords } from '../ManualVisitRecords';
import type { ManualVisitRecords as Service } from '../manualVisitRecordService';

test('shows a deleted source without showing the question body or an open action', async () => {
  const service = {
    load: jest.fn().mockResolvedValue([]),
    loadDeletedSourceAnswers: jest.fn().mockResolvedValue([
      {
        id: 'detached',
        sourceDeleted: true,
        questionText: 'Synthetic deleted question body',
        answer: 'Synthetic retained official answer',
      },
    ]),
    saveManual: jest.fn(),
    edit: jest.fn(),
  } as unknown as Service;
  await render(
    <ManualVisitRecords appointmentId="visit-1" open={async () => service} />,
  );
  await screen.findByText('출처 삭제됨');
  expect(screen.getByText('Synthetic retained official answer')).toBeVisible();
  expect(screen.queryByText('Synthetic deleted question body')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('a read-only appointment distinguishes failed loading from no preserved answers and retries', async () => {
  const loadDeletedSourceAnswers = jest
    .fn()
    .mockRejectedValueOnce(new Error('synthetic read error'))
    .mockResolvedValueOnce([
      {
        id: 'retained',
        sourceDeleted: true,
        answer: 'Synthetic independently authored answer',
      },
    ]);
  const service = {
    load: jest.fn(),
    loadDeletedSourceAnswers,
  } as unknown as Service;
  await render(
    <ManualVisitRecords
      appointmentId="visit-1"
      open={async () => service}
      onlyDeletedSources
    />,
  );
  await screen.findByRole('alert');
  expect(
    screen.getByText('출처가 삭제된 답변을 불러오지 못했어요.'),
  ).toBeVisible();
  expect(screen.queryByText('출처 삭제됨')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '다시 불러오기' }));
  await screen.findByText('Synthetic independently authored answer');
  expect(screen.getByText('출처 삭제됨')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(service.load).not.toHaveBeenCalled();
});
