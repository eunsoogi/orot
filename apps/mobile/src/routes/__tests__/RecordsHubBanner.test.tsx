import { render, screen, within } from '@testing-library/react-native';
import { RecordsHeading } from '../RecordsRouteEntries';

test('keeps a single scalable Records title without a recording action or banner', async () => {
  await render(<RecordsHeading />);
  const heading = within(screen.getByTestId('records-hub-header'));
  const title = heading.getByRole('header', { name: '기록' });
  expect(title).toBeVisible();
  expect(title.props.maxFontSizeMultiplier).toBeUndefined();
  expect(heading.queryByRole('button', { name: '새 상담 녹음' })).toBeNull();
  expect(screen.queryByTestId('records-subtitle')).toBeNull();
  expect(screen.queryByTestId('records-section-tabs')).toBeNull();
});
