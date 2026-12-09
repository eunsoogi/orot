import { render, screen } from '@testing-library/react-native';
import { t, type TranslationKey } from '../../i18n';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';

// Every report widget follows one empty-state rule: the empty line states
// the fact and what can be made, the action uses the title's noun and stays
// enabled when only a saved result is missing, and a disabled action always
// states its reason.
const shared = [
  ['visit-questions', 'visit'],
  ['daily-report', 'daily'],
  ['health-summary', 'summary'],
] as const;

test.each(shared)(
  '%s: empty state uses the shared copy and an enabled action',
  async (intent, name) => {
    await render(
      <OverviewArtifactWidget
        intent={intent}
        state={{ status: 'empty' }}
        onCreate={jest.fn()}
      />,
    );
    const id = `overview-artifact-${intent}`;
    const status = screen.getByTestId(`${id}-status`);
    expect(status).toHaveTextContent(
      t(`overview.widget.${name}.empty` as TranslationKey),
    );
    expect(status).toHaveProp('accessibilityLiveRegion', 'none');
    const action = screen.getByTestId(`${id}-create`);
    expect(action).toBeEnabled();
    expect(action).toHaveTextContent(
      t(`overview.widget.${name}.create` as TranslationKey),
    );
    expect(screen.queryByTestId(`${id}-create-blocked`)).toBeNull();
  },
);

test.each(shared)(
  '%s: a disabled action states its reason and offers the recovery',
  async intent => {
    const recover = jest.fn();
    await render(
      <OverviewArtifactWidget
        intent={intent}
        state={{ status: 'empty' }}
        onCreate={jest.fn()}
        disabled
        blocked={{ reason: 'restore', recover }}
      />,
    );
    const id = `overview-artifact-${intent}-create`;
    expect(screen.getByTestId(id)).toBeDisabled();
    expect(screen.getByTestId(`${id}-blocked`)).toHaveTextContent(
      t('overview.widget.blocked.restore'),
    );
    expect(screen.getByTestId(`${id}-recover`)).toHaveTextContent(
      t('overview.widget.recover.retry'),
    );
  },
);

test('possibilities: empty state uses the shared copy and an enabled action', async () => {
  await render(
    <OverviewPossibilityArtifact
      artifact={{ state: 'empty', canCreate: true, create: jest.fn() }}
    />,
  );
  expect(screen.getByTestId('overview-possibility-status')).toHaveTextContent(
    t('overview.widget.possibility.empty'),
  );
  const action = screen.getByTestId('overview-create-possibility');
  expect(action).toBeEnabled();
  expect(action).toHaveTextContent(t('overview.widget.possibility.create'));
});

test('possibilities: a disabled action without a named cause still states a reason', async () => {
  await render(
    <OverviewPossibilityArtifact
      artifact={{ state: 'empty', canCreate: false, create: jest.fn() }}
    />,
  );
  expect(screen.getByTestId('overview-create-possibility')).toBeDisabled();
  expect(
    screen.getByTestId('overview-possibility-create-blocked'),
  ).toHaveTextContent(t('overview.widget.blocked.conversation'));
});

test('a failed read is the only announced state', async () => {
  await render(
    <OverviewArtifactWidget
      intent="daily-report"
      state={{ status: 'error' }}
      onCreate={jest.fn()}
      onRetry={jest.fn()}
    />,
  );
  const status = screen.getByTestId('overview-artifact-daily-report-status');
  expect(status).toHaveTextContent(t('overview.widget.daily.error'));
  expect(status).toHaveProp('accessibilityRole', 'alert');
  expect(
    screen.getByTestId('overview-artifact-daily-report-retry'),
  ).toBeTruthy();
});
