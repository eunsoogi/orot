import { MAX_DECLARED_RESULTS_PER_TURN } from '@orot/agent-runtime';
import { featureToolLists } from '../../aiFeatures/integration/testSupport/featureToolLists';

const text = 'aiFeatures/integration/__tests__/repeatedRefusedTools.test.ts';
const voice = '../../scripts/tests/LiveVoiceInterruptedDeclaredResults.swift';
const recordings =
  'conversationTools/__tests__/repeatedRefusedToolsRecordings.sqlite.test.ts';

/** Where a model that keeps calling refused tools is shown to end in one
 * final step, and to be told once which listed tools can act. Questions about an attachment share one tool owner and turn. */
const bounded: Record<string, string> = {
  'voice call with v3 consent': voice,
  'voice call with v4 consent': voice,
  'voice call with v5 consent': voice,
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

test('every feature has a synthetic declared-result turn acceptance test', () => {
  expect(
    Object.keys(featureToolLists).filter(feature => !(feature in bounded)),
  ).toEqual([]);
});

test.each([...new Set(Object.values(bounded).filter(file => file !== voice))])(
  '%s drives a model that never stops calling refused tools',
  file => {
    const { readFileSync } = require('node:fs') as {
      readFileSync(path: string, encoding: 'utf8'): string;
    };
    expect(readFileSync(`src/${file}`, 'utf8')).toContain('endlessInputs');
  },
);

test('voice uses the same bound, repeat rule, and actual host acknowledgement matrix', () => {
  const { readFileSync } = require('node:fs') as {
    readFileSync(path: string, encoding: 'utf8'): string;
  };
  const fixture = readFileSync(voice, 'utf8');
  const native = readFileSync(
    'ios/OrotMobile/LiveDeclaredResultTurn.swift',
    'utf8',
  );
  expect(Number(/static let limit = (\d+)/.exec(native)?.[1])).toBe(
    MAX_DECLARED_RESULTS_PER_TURN,
  );
  expect(fixture).toContain('limit(2, varied: false)');
  expect(fixture).toContain('limit(16, varied: true)');
  expect(fixture).toContain('outside-consent read stays private and counts');
  expect(fixture).toContain('final response cannot run tools');
  expect(fixture).toContain('tool setting wait: ');
  expect(
    readFileSync(
      '../../scripts/tests/native-swift-regressions-host.sh',
      'utf8',
    ),
  ).toContain('LiveDeclaredResultTurn');
});
