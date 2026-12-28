import '../../../test-support/mocks/hiddenSymbols';
import { render, screen, within } from '@testing-library/react-native';
import { createManualHistoryTestRepository } from '../../../test-support/manualHistoryTestRepository';
import { HistoryMemoryDetail } from '../HistoryMemoryDetail';

test.each([2, 3])(
  'each of %i versions has the label next to its own displayed content',
  async count => {
    const repository = createManualHistoryTestRepository();
    const draft = (sequence: number) => ({
      kind: 'note' as const,
      title: `Synthetic version ${sequence}`,
      details: `Synthetic details for version ${sequence}.`,
      effectiveDate: { status: 'unknown' as const },
    });
    const versions = [await repository.create(draft(1))];
    for (let sequence = 2; sequence <= count; sequence++) {
      versions.push(
        await repository.correct(versions.at(-1)!.id, draft(sequence)),
      );
    }
    const current = versions.at(-1)!;
    await render(
      <HistoryMemoryDetail
        record={current}
        onChanged={jest.fn()}
        onDeleted={jest.fn()}
        openRepository={async () => repository}
      />,
    );
    const history = within(
      await screen.findByTestId('manual-history-correction-history'),
    );
    expect(
      history
        .getAllByTestId(/^manual-history-version-/)
        .map(row => row.props.testID),
    ).toEqual(versions.map(version => 'manual-history-version-' + version.id));
    for (const version of versions) {
      const row = within(
        history.getByTestId('manual-history-version-' + version.id),
      );
      const latest = version.id === current.id;
      expect(row.getByText(version.title)).toBeVisible();
      expect(row.getByText(version.details)).toBeVisible();
      expect(row.getByText(latest ? '현재 내용' : '이전 내용')).toBeVisible();
      expect(row.queryByText(latest ? '이전 내용' : '현재 내용')).toBeNull();
    }
  },
);
