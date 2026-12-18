import assert from 'node:assert/strict';
import test from 'node:test';
import { readGoogleModelLifecycles } from '../../google-model-lifecycle-evidence.mjs';
import { assembleGoogleCatalog } from '../../refresh-google-model-evidence.mjs';

const row = (id, end, note = '') =>
  '<tr><td> `' + id + '` </td><td>Release</td><td>' + end + '</td><td>' + note + '</td></tr>';
const schedule = [
  '## Models {#models}',
  '> `prior-access` is not deprecated. Access to `prior-access` requires prior usage.',
  '> `announced` is deprecated, but its exact model remains operational for existing users.',
  row('date-001', 'May 7, 2027'),
  row('early-date-still-listed', 'June 16, 2025'),
  row('no-announcement', 'No shutdown date announced'),
  row('choice-001', 'No shutdown date announced'),
  row(
    'forwarded-active-section',
    'N/A',
    'The endpoint automatically routes API requests to `no-announcement`.',
  ),
  '### Deprecated models {#deprecated}',
  row('confirmed-shutdown', 'March 9, 2026'),
  row(
    'forwarded-legacy',
    'December 1, 2026',
    'The endpoint automatically routes to `no-announcement`.',
  ),
].join('\n');

test('earliest date is not a shutdown, while confirmed retirement and forwarding stay distinct', () => {
  const parsed = readGoogleModelLifecycles(schedule);
  assert.deepEqual(parsed.get('date-001'), {
    lifecycle: 'active',
    earliestShutdown: 'May 7, 2027',
  });
  assert.deepEqual(parsed.get('early-date-still-listed'), {
    lifecycle: 'active',
    earliestShutdown: 'June 16, 2025',
  });
  assert.equal(parsed.get('confirmed-shutdown').lifecycle, 'retired');
  assert.equal(parsed.get('forwarded-active-section').lifecycle, 'forwarded');
  assert.equal(parsed.get('forwarded-legacy').lifecycle, 'forwarded');
  assert.equal(parsed.get('prior-access').lifecycle, 'restricted');
  assert.equal(parsed.get('announced').lifecycle, 'deprecated');
  assert.equal(parsed.get('no-announcement').lifecycle, 'active');
});

function page(id, inputs, output, features) {
  return [
    'Model code',
    '</th>',
    '<th>',
    '`' + id + '`',
    '**Inputs**',
    inputs,
    '**Output**',
    output,
    ...features,
  ].join('\n');
}
test('the generated evidence separates exact tool-text, structured-image and Decisions capabilities', () => {
  const ids = [
    'date-001',
    'confirmed-shutdown',
    'forwarded-legacy',
    'announced',
    'voice-001',
    'image-001',
    'choice-001',
    'prior-access',
  ];
  const paths = ids.map((id) => '/docs/models/' + id);
  const pages = new Map(
    paths.map((path, i) => {
      const id = ids[i];
      if (id === 'choice-001')
        return [
          path,
          page(id, 'Text, Image', 'Calibrated probabilities (yes/no, choice)', [
            '[**Calibrated decisions**](/docs/decisions-api)',
            'Supported',
            'https://generativelanguage.googleapis.com/v1beta/decisions',
          ]),
        ];
      const output = id === 'voice-001' ? 'Audio' : id === 'image-001' ? 'Image' : 'Text';
      const inputs = id === 'announced' ? 'Text' : 'Text, Image';
      return [
        path,
        page(id, inputs, output, [
          '[**Structured outputs**](/docs/structured-output)',
          'Supported',
          '[**Function calling**](/docs/function-calling)',
          'Supported',
        ]),
      ];
    }),
  );
  const index = paths.map((p) => '[entry](' + p + ')').join('\n');
  const result = assembleGoogleCatalog(index, schedule, pages);
  assert.deepEqual(result.models, [
    {
      id: 'announced',
      conversation: true,
      structuredImage: false,
      lifecycle: 'deprecated',
    },
    {
      id: 'date-001',
      conversation: true,
      structuredImage: true,
      lifecycle: 'active',
      earliestShutdown: 'May 7, 2027',
    },
  ]);
  assert.deepEqual(result.decisions, [
    { id: 'choice-001', text: true, image: true, lifecycle: 'active' },
  ]);
});

test('fail closed if a changed source no longer demonstrates confirmed lifecycle rows', () => {
  assert.throws(() => readGoogleModelLifecycles(row('date-001', 'May 7, 2027')), /Missing Google/);
});
