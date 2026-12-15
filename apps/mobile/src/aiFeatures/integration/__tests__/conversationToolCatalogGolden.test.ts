import { t } from '../../../i18n';
import { conversationToolCatalog } from '../conversationToolCatalog';
import { canonicalLiveCommonRegistration } from '../../../voiceConversation/ownedLiveConversationDeclarations';
import { liveCommonCatalog } from '../../../voiceConversation/liveConversationReadCatalog';
import {
  currentLiveConversationToolsVersion,
  liveCommonPolicies,
  widestLiveCommonPolicy,
} from '../../../voiceSettings/liveResponsesSettingsIdentity';

// Golden output of main 222f8b0f9 (#3895 AC7, AC9), with the Live states of
// #3938: each tool a voice call leaves out names the declared precondition it
// lacks, and the visit questions save is declared. These literals are the one
// stated place that restates the current tools: a change here is a
// user-visible or Live registration change and needs its own review.
// prettier-ignore
const golden = [
  ['health', 'local-health-context', 'health', 'read', 'available', 'available'],
  ['health', 'local-typed-heart-rate', 'heartRate', 'read', 'available', 'heart-rate-confirmation'],
  ['records', 'local-personal-records', 'records', 'read', 'available', 'available'],
  ['records', 'local-medical-documents', 'documents', 'read', 'available', 'available'],
  ['records', 'artifact-personal-source', 'recordSource', 'read', 'available', 'available'],
  ['records', 'local-saved-recording-transcript', 'recordingTranscript', 'read', 'available', 'recording-in-request'],
  ['memory', 'local-reviewed-memory', 'memory', 'read', 'available', 'available'],
  ['memory', 'artifact-reviewed-memory-source', 'memorySource', 'read', 'available', 'available'],
  ['saved', 'local-generated-artifacts', 'summaries', 'read', 'available', 'available'],
  ['saved', 'local-conversation-artifacts', 'conversations', 'read', 'available', 'available'],
  ['saved', 'local-research-artifacts', 'research', 'read', 'available', 'available'],
  ['search', 'public-web-search', 'web', 'read', 'with-search-consent', 'with-search-consent'],
  ['search', 'europe-pmc-publication-search', 'literature', 'read', 'with-search-consent', 'with-search-consent'],
  ['save', 'save-ordinary-conversation-memory', 'ordinaryMemory', 'action', 'available', 'finalized-user-request'],
  ['save', 'save-past-health-history', 'statedMemory', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-prior-user-statement', 'priorStatement', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-current-user-statement', 'currentStatement', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-conversation-answer', 'answer', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-daily-report', 'dailyReport', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-possibilities-report', 'possibilities', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-health-summary', 'healthSummary', 'action', 'available', 'finalized-user-request'],
  ['save', 'remember-visit-questions', 'visitQuestions', 'action', 'available', 'finalized-user-request'],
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
];
const searches = ['public-web-search', 'europe-pmc-publication-search'];

test('projects the catalog rows and the gap sentence', () => {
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
  const gap = t('settings.aiTools.liveGap', { count: catalog.liveUnavailable });
  expect(gap).toBe(
    '음성 통화에서는 도구 11개를 쓰지 않아요. 도구마다 필요한 조건은 아래 목록에 있어요.',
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
