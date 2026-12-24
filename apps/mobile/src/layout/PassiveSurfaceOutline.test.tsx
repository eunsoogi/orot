import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { BloodPressureImportCompletion } from '../healthkit/bloodPressure/BloodPressureImportCompletion';
import { ConversationHistoryPreview } from '../ragConversation/ConversationHistoryPreview';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
} from '../routes/overview/OverviewMetricCard';
import { metricCardProjection } from '../routes/overview/testSupport/overviewMetricCardFixture';
import { appColors } from './appColors';
import { appRadii } from './appRadii';

test('History preview is filled without an outer stroke and still has a heading', async () => {
  await render(<ConversationHistoryPreview session={null} />);
  expect(screen.getByTestId('conversation-history-preview')).toHaveStyle({
    borderWidth: 0,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.xl,
  });
  expect(screen.getByRole('header')).toBeVisible();
});

test('blood pressure totals have no outer stroke, but retain the row separator and actions', async () => {
  const open = jest.fn();
  await render(
    <BloodPressureImportCompletion
      status="complete"
      summary={{ saved: 2, deleted: 1 }}
      onOpenLibrary={open}
      onRetry={jest.fn()}
    />,
  );
  const card = screen.getByTestId('blood-pressure-result-summary');
  expect(card).toHaveStyle({
    borderWidth: 0,
    backgroundColor: appColors.surface,
  });
  expect(
    card.children.some(
      node =>
        typeof node !== 'string' &&
        StyleSheet.flatten(node.props.style)?.height ===
          StyleSheet.hairlineWidth,
    ),
  ).toBe(true);
  expect(
    screen.getByTestId('blood-pressure-result-saved-count'),
  ).toHaveTextContent('2개');
  await fireEvent.press(screen.getByTestId('blood-pressure-open-library'));
  expect(open).toHaveBeenCalledTimes(1);
});

test.each(['measured', 'settled'] as const)(
  '%s metric tiles keep the filled shell without its decorative stroke',
  async state => {
    await render(
      state === 'measured' ? (
        <OverviewMetricCard
          metric={metricCardProjection('restingHeartRate', 61)}
          width={320}
        />
      ) : (
        <OverviewMetricStatusCard
          metric="restingHeartRate"
          state="settled"
          message="합성 상태"
          width={320}
        />
      ),
    );
    expect(screen.getByTestId('overview-metric-restingHeartRate')).toHaveStyle({
      borderWidth: 0,
      backgroundColor: appColors.overviewWidgetSurface,
      borderRadius: appRadii.xl,
    });
    expect(
      screen.getByTestId('overview-metric-summary-restingHeartRate'),
    ).toBeVisible();
  },
);
