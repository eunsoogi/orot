import { render, screen } from '@testing-library/react-native';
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
