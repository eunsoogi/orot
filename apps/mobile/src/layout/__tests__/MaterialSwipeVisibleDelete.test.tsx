import { fireEvent, render, screen } from '@testing-library/react-native';
import { dragReportSwipe } from '../../generatedReports/testSupport/dragReportSwipe';
import { GeneratedReportRows } from '../../generatedReports/GeneratedReportRows';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { SwipeActionIconTiles } from '../SwipeActionIconTiles';

const report = {
  id: 'synthetic-report',
  key: 'conversation:synthetic-report',
  kind: 'possibilities',
  origin: 'conversation',
  unavailable: false,
  createdAt: '2035-01-01T00:00:00Z',
} satisfies GeneratedReportRow;

test('generated material sends the short visual title with its distinct descriptive accessibility label', async () => {
  const remove = jest.fn();
  const open = jest.fn();
  const props = {
    pagination: 'idle' as const,
    onOpen: open,
    onMore: jest.fn(),
  };
  const view = await render(
    <GeneratedReportRows
      {...props}
      rows={[
        report,
        { ...report, id: 'unavailable', key: 'unavailable', unavailable: true },
      ]}
      onRemove={remove}
    />,
  );
  const id = 'generated-report-remove-' + report.key;
  expect(screen.queryByTestId('generated-report-swipe-unavailable')).toBeNull();
  const release = await dragReportSwipe(report.key);
  expect(remove).not.toHaveBeenCalled();
  await release();
  const action = await screen.findByRole('button', {
    name: '이 목록에서 삭제',
  });
  expect(action).toHaveProp('testID', id);
  expect(
    screen.getByTestId(id + '-caption', { includeHiddenElements: true }),
  ).toHaveTextContent('삭제');
  await fireEvent.press(action);
  expect(remove).toHaveBeenCalledWith(report);
  expect(open).not.toHaveBeenCalled();

  await view.rerender(<GeneratedReportRows {...props} rows={[report]} />);
  expect(
    screen.queryByTestId('generated-report-swipe-' + report.key),
  ).toBeNull();
});

test('fallback tile hides the visual caption from accessibility and preserves the owning label', async () => {
  const onPress = jest.fn();
  await render(
    <SwipeActionIconTiles
      disabled={false}
      testID="fixture"
      actions={[
        {
          tone: 'destructive',
          label: '이 목록에서 삭제',
          testID: 'delete',
          symbol: 'trash',
          onPress,
        },
      ]}
    />,
  );
  const action = screen.getByRole('button', { name: '이 목록에서 삭제' });
  const caption = screen.getByTestId('delete-caption', {
    includeHiddenElements: true,
  });
  expect(caption).toHaveTextContent('삭제');
  expect(caption.props.accessibilityElementsHidden).toBe(true);
  expect(caption.props.importantForAccessibility).toBe('no');
  expect(onPress).not.toHaveBeenCalled();
  await fireEvent.press(action);
  expect(onPress).toHaveBeenCalledTimes(1);
});
