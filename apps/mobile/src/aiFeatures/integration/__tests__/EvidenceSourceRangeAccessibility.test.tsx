// Synthetic data only.
import { render, screen } from '@testing-library/react-native';
import { EvidenceSourceSections } from '../EvidenceSourceSections';

test('a row value with a spoken form gives it to VoiceOver', async () => {
  await render(
    <EvidenceSourceSections
      sections={[
        {
          title: '녹음 전사',
          rows: [
            {
              label: '녹음 구간',
              value: '1:01–1:04',
              accessibilityLabel: '1분 1초부터 1분 4초까지',
            },
            { label: '출처', value: '녹음' },
          ],
        },
      ]}
    />,
  );
  expect(screen.getByText('1:01–1:04')).toHaveProp(
    'accessibilityLabel',
    '1분 1초부터 1분 4초까지',
  );
  expect(screen.getByText('녹음')).not.toHaveProp('accessibilityLabel');
});
