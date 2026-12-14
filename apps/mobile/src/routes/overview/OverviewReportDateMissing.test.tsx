import { render, screen } from '@testing-library/react-native';
import { OverviewReportLauncher } from './OverviewReportNavigation';

test.each([undefined, '2035-01-01', 'invalid'])(
  'does not add a date for an absent or non-instant saved value (%s)',
  async savedDate => {
    await render(
      <OverviewReportLauncher
        kind="possibilities"
        savedDate={savedDate}
        receipt="ready"
        onOpen={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '질병 가능성' })).toBeEnabled();
    expect(screen.queryByText(/^기록 시각:/u)).toBeNull();
  },
);
