import { t } from '../../../i18n';
import { conversationToolCatalog } from '../conversationToolCatalog';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/ownedLiveConversationDeclarations';
import { liveCommonCatalog } from '../../../voiceConversation/liveConversationReadCatalog';
import {
  currentLiveConversationToolsVersion,
  liveCommonPolicies,
  widestLiveCommonPolicy,
} from '../../../voiceSettings/liveResponsesSettingsIdentity';

// Heart-rate reads now use local-health-context. This catalog includes
// visit-question bookmarks and marks missing voice offers as pending.
// Review changes here against both Settings and the Live registration.
// prettier-ignore
const golden = [
  ['health', 'local-health-context', 'health', 'read', 'available', 'available'],
  ['records', 'local-personal-records', 'records', 'read', 'available', 'available'],
  ['records', 'local-medical-documents', 'documents', 'read', 'available', 'available'],
  ['records', 'artifact-personal-source', 'recordSource', 'read', 'available', 'available'],
  ['records', 'local-saved-recording-transcript', 'recordingTranscript', 'read', 'available', 'available'],
  ['memory', 'local-reviewed-memory', 'memory', 'read', 'available', 'available'],
  ['memory', 'artifact-reviewed-memory-source', 'memorySource', 'read', 'available', 'available'],
  ['saved', 'local-generated-artifacts', 'summaries', 'read', 'available', 'available'],
  ['saved', 'local-conversation-artifacts', 'conversations', 'read', 'available', 'available'],
  ['saved', 'local-research-artifacts', 'research', 'read', 'available', 'available'],
  ['search', 'public-web-search', 'web', 'read', 'with-search-consent', 'with-search-consent'],
  ['search', 'europe-pmc-publication-search', 'literature', 'read', 'with-search-consent', 'with-search-consent'],
  ['save', 'save-ordinary-conversation-memory', 'ordinaryMemory', 'action', 'available', 'available'],
  ['save', 'save-past-health-history', 'statedMemory', 'action', 'available', 'available'],
  ['save', 'remember-prior-user-statement', 'priorStatement', 'action', 'available', 'available'],
  ['save', 'remember-current-user-statement', 'currentStatement', 'action', 'available', 'available'],
  ['save', 'remember-conversation-answer', 'answer', 'action', 'available', 'available'],
  ['save', 'remember-daily-report', 'dailyReport', 'action', 'available', 'available'],
  ['save', 'remember-possibilities-report', 'possibilities', 'action', 'available', 'available'],
  ['save', 'remember-health-summary', 'healthSummary', 'action', 'available', 'available'],
  ['save', 'remember-visit-questions', 'visitQuestions', 'action', 'available', 'available'],
] as const;

const v4Tools = [
  'local-health-context',
  'local-personal-records',
  'local-reviewed-memory',
  'local-medical-documents',
  'local-generated-artifacts',
  'local-conversation-artifacts',
  'local-research-artifacts',
  'artifact-personal-source',
  'artifact-reviewed-memory-source',
  'local-saved-recording-transcript',
  // The saves of the user's words, then of a stored original, follow the
  // reads; searches stay last.
  'save-ordinary-conversation-memory',
  'save-past-health-history',
  'remember-prior-user-statement',
  'remember-current-user-statement',
  'remember-conversation-answer',
  'remember-daily-report',
  'remember-possibilities-report',
  'remember-health-summary',
  'remember-visit-questions',
];
const searches = ['public-web-search', 'europe-pmc-publication-search'];

test('projects the same catalog and gap sentence as before, plus one row', () => {
  const catalog = conversationToolCatalog();
  const rows = catalog.groups.flatMap(({ group, tools }) =>
    tools.map(tool => [
      group,
      tool.id,
      tool.copyKey,
      tool.kind,
      tool.text,
      tool.live,
    ]),
  );
  expect(rows).toEqual(golden.map(row => [...row]));
  expect(catalog.groups.map(group => group.group)).toEqual([
    ...new Set(golden.map(row => row[0])),
  ]);
  // The counts follow the rows; another PR can remove a row without
  // touching this sentence.
  const count = (...states: string[]) =>
    golden.filter(row => states.includes(row[5])).length;
  expect(catalog.livePending).toBe(count('pending'));
  expect(
    t('settings.aiTools.livePending', { count: catalog.livePending }),
  ).toBe(
    `도구 ${count('pending')}개는 음성 통화에서도 쓸 수 있도록 준비 중이에요. 지금은 글 대화에서 써요.`,
  );
});

test('common-tools-v4 and v5 register the same tools in the same order', () => {
  const names = (policy: string, granted: string[] = []) =>
    canonicalLiveCommonRegistration({ policy } as never, granted).tools.map(
      tool => tool.name,
    );
  expect(names('common-tools-v4')).toEqual(v4Tools);
  expect(names('common-tools-v5')).toEqual(v4Tools);
  expect(names('common-tools-v5', [searches[0]!])).toEqual([
    ...v4Tools,
    searches[0],
  ]);
  expect(names('common-tools-v5', [searches[1]!])).toEqual([
    ...v4Tools,
    searches[1],
  ]);
  expect(names('common-tools-v5', searches)).toEqual([...v4Tools, ...searches]);
});

test('reads Live availability from the one widest Live policy', () => {
  // The newest policy is the widest; a newer member moves this value and
  // its `satisfies` with the current tools version.
  expect(widestLiveCommonPolicy).toBe(liveCommonPolicies.at(-1));
  expect(widestLiveCommonPolicy).toBe(
    `common-tools-${currentLiveConversationToolsVersion}`,
  );
  const tools = (policy: (typeof liveCommonPolicies)[number]) =>
    liveCommonCatalog(policy).manifest.tools.map(tool => tool.name);
  for (const policy of liveCommonPolicies)
    expect(tools(widestLiveCommonPolicy)).toEqual(
      expect.arrayContaining(tools(policy)),
    );
  expect(tools(widestLiveCommonPolicy)).toEqual([...v4Tools, ...searches]);
  expect(conversationToolCatalog()).toEqual(
    conversationToolCatalog(tools(widestLiveCommonPolicy)),
  );
});
