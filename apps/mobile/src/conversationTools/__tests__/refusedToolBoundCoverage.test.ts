import { featureToolLists } from '../../aiFeatures/integration/testSupport/featureToolLists';

const text = 'aiFeatures/integration/__tests__/repeatedRefusedTools.test.ts';
const recordings =
  'conversationTools/__tests__/repeatedRefusedToolsRecordings.sqlite.test.ts';

/** Where a model that keeps calling refused tools is shown to end in one
 * final step, and to be told once which listed tools can act. Questions about an attachment share one tool owner and turn. */
const bounded: Record<string, string> = {
  'typed Conversation': text,
  'Conversation shortcut': text,
  'Disease Possibility': text,
  'Visit Questions': text,
  'Health Pattern Finder': text,
  'photo turn': text,
  'Daily Summary':
    'aiFeatures/integration/__tests__/dailyReportOutsideConsent.sqlite.test.ts',
  'recording candidates': recordings,
  'recording recap': recordings,
  'attached file question': recordings,
  'attached recording question': recordings,
  'attached saved material question': recordings,
  'attached health records question': recordings,
};

test('a voice call is the only feature whose turn has no bound on refused tools and names no usable tool yet', () => {
  // The voice service runs a call's tool loop itself; #4432 brings the same
  // rules to it and then removes this exception.
  const unbounded = Object.keys(featureToolLists).filter(
    feature => !(feature in bounded),
  );
  expect(unbounded).toEqual([
    'voice call with v3 consent',
    'voice call with v4 consent',
    'voice call with v5 consent',
  ]);
});

test.each([...new Set(Object.values(bounded))])(
  '%s drives a model that never stops calling refused tools',
  file => {
    const { readFileSync } = require('node:fs') as {
      readFileSync(path: string, encoding: 'utf8'): string;
    };
    expect(readFileSync(`src/${file}`, 'utf8')).toContain('endlessInputs');
  },
);
