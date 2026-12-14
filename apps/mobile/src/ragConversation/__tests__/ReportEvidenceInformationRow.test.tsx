import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { ConversationA2UISurface } from '../ConversationA2UISurface';
import { ReportA2UISection } from '../ReportA2UISection';
import { reportA2UISectionRoot } from '../reportA2UISurface';

const first =
  '뒷받침 근거가 있는 아주 긴 기록 이름과 원래 순서로 보존하는 설명 1개';
const second =
  '반대 근거가 있는 아주 긴 기록 이름과 원래 순서로 보존하는 설명 2개';
const section = { paragraphs: ['합성 보고서'], evidence: [first, second] };

test.each([undefined, 'savedReader', 'dailyDetail', 'healthSummary'] as const)(
  '%s keeps one leading group and lets expanded evidence captions wrap',
  async appearance => {
    await render(
      <View style={{ width: 190 }}>
        <ReportA2UISection
          section={section}
          fallback={null}
          appearance={appearance}
        />
      </View>,
    );
    const row = screen.getByTestId('conversation-a2ui-row');
    await fireEvent(row, 'layout', { nativeEvent: { layout: { width: 740 } } });
    expect(row).toHaveStyle({
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'flex-start',
      gap: appSpacing.sm,
    });
    const labels = within(row).getByTestId('report-evidence-labels');
    expect(labels).toHaveStyle({
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: appSpacing.xs,
      flexShrink: 1,
      minWidth: 0,
    });
    const label = within(labels).getByText(first);
    expect(label.props.allowFontScaling).toBe(true);
    expect(label.props.numberOfLines).toBeUndefined();
    expect(within(labels).getByText(second)).toBeVisible();
    expect(within(row).queryByRole('button')).toBeNull();
  },
);

test('same descriptor outside an app-owned report keeps the generic model row', async () => {
  const root = reportA2UISectionRoot(section);
  if (!root) throw new Error('Expected synthetic info/caption controls');
  await render(<ConversationA2UISurface root={root} />);
  const row = screen.getByTestId('conversation-a2ui-row');
  await fireEvent(row, 'layout', { nativeEvent: { layout: { width: 740 } } });
  expect(within(row).queryByTestId('report-evidence-labels')).toBeNull();
  expect(within(row).getByText(first)).toBeVisible();
});

test('no evidence creates no decorative group or action', async () => {
  await render(
    <ReportA2UISection
      section={{ paragraphs: section.paragraphs }}
      fallback={null}
    />,
  );
  expect(screen.queryByTestId('report-evidence-labels')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
