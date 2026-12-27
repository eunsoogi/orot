import '../../../test-support/mocks/hiddenSymbols';
import { render, screen, within } from '@testing-library/react-native';
import { createManualHistoryTestRepository } from '../../../test-support/manualHistoryTestRepository';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';

test('the correction history names the earlier and the current version', async () => {
  const repository = createManualHistoryTestRepository();
  const draft = {
    kind: 'note' as const,
    title: 'Synthetic original',
    details: 'Synthetic details.',
    effectiveDate: { status: 'unknown' as const },
  };
  const original = await repository.create(draft);
  const corrected = await repository.correct(original.id, draft);
  const openRepository = async () => repository;
  await render(
    <HistoryMemoryDetail
      record={corrected}
      onChanged={jest.fn()}
      onDeleted={jest.fn()}
      openRepository={openRepository}
    />,
  );
  const version = (id: string) =>
    within(screen.getByTestId('manual-history-version-' + id));
  expect(version(original.id).getByText('이전 내용')).toBeTruthy();
  expect(version(corrected.id).getByText('현재 내용')).toBeTruthy();
});
