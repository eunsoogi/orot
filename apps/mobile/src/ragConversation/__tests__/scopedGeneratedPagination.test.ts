import { recordFirstResponsePrompt } from '../../agent/execution/recordFirstResponsePrompt';
import { observedRecordAnswerPolicy } from '../../agent/execution/observedRecordAnswerPolicy';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { conversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import { guidedLookupTools } from '../guidedLookupTask';
import { scopeConversationTask } from '../scopedConversationTask';

type Options = Parameters<typeof scopeConversationTask>[1];
const source = 'synthetic-saved-metadata';
const saved: EvidenceBatch = {
  items: [
    {
      sourceKind: 'generated_artifact',
      sourceId: source,
      sourceRevision: 'source-revision',
      evidenceId: 'synthetic-evidence-id',
      evidenceRevision: 'evidence-revision',
      content: 'Synthetic catalog label only',
      effectiveTime: null,
      locator: null,
      reviewState: 'unreviewed',
    },
  ],
  coverage: [],
  conflicts: [],
};
const empty = {
  items: [],
  coverage: [],
  conflicts: [],
} satisfies EvidenceBatch;
const provenance = 'A generated_artifact is a historical AI output';
const pagination =
  'A paged result is not an exhaustive search; use its nextCursor for more results. When asked to continue on a later turn, reuse the earlier search query so the local tool continues its saved page. ';
const withoutPagination = (prompt: string) =>
  prompt.replace(pagination, '').replace(pagination.trim(), '').trimEnd();
const tool = (
  id: string,
  sourceKind: EvidenceSearchTool['sourceKind'] = 'generated_artifact',
) => ({ id, sourceKind }) as EvidenceSearchTool;
function options(
  tools: readonly EvidenceSearchTool[],
  sourceIds?: readonly string[],
) {
  return {
    workflow: {
      execution: {
        allowedScope: {
          sourceKinds: ['generated_artifact', 'personal_record'],
          ...(sourceIds && { sourceIds }),
        },
      },
      tools,
    },
  } as unknown as Options;
}
function restore(taskVersion: string) {
  const task = restoreConversationTask({
    taskType: freshConversationTask.taskType,
    taskVersion,
  });
  if (!task) throw Error('Missing exact restored task: ' + taskVersion);
  return task;
}

test('loaded saved metadata retains provenance without implying a paged read', () => {
  const scoped = scopeConversationTask(
    freshConversationTask,
    options([]),
    saved,
  );
  const legacy = restore('79:75:000100');
  expect(legacy.systemPrompt).toContain(pagination.trim());
  expect(scoped.systemPrompt).toContain(provenance);
  expect(scoped.systemPrompt).not.toContain(pagination.trim());
  expect(scoped.taskVersion).toBe('81:75:000100:no-page');
  expect(restore('80:75:000100:no-page').systemPrompt).toBe(
    withoutPagination(legacy.systemPrompt),
  );
  expect(scoped.systemPrompt).toContain('Reply naturally with empty citations');
  expect(restore(scoped.taskVersion).systemPrompt).toBe(scoped.systemPrompt);
  expect(restore('80:75:000100:no-page').resultSchema).toBe(
    freshConversationTask.resultSchema,
  );
  expect(scoped.resultSchema).toHaveProperty(
    'properties.answerKind.description',
    expect.stringContaining('empty top-level citations'),
  );
  expect(scoped.validateResult).toBe(freshConversationTask.validateResult);
  expect(guidedLookupTools(scoped, [])).toEqual([]);
  expect(
    scopeConversationTask(freshConversationTask, options([]), empty)
      .taskVersion,
  ).toBe('81:75:000000');
});

test.each([
  conversationToolDeclarations.summaries.id,
  conversationToolDeclarations.conversations.id,
  conversationToolDeclarations.research.id,
])('only the already admitted paged saved-search tool %s keeps paging', id => {
  const offered = [tool(id)];
  const scoped = scopeConversationTask(
    freshConversationTask,
    options(offered),
    saved,
  );
  expect(scoped.taskVersion).toBe('81:75:000100');
  expect(scoped.systemPrompt).toBe(restore(scoped.taskVersion).systemPrompt);
  expect(scoped.systemPrompt).toContain(pagination.trim());
  expect(guidedLookupTools(scoped, offered)).toBe(offered);

  const disallowed = scopeConversationTask(
    freshConversationTask,
    options(offered, []),
    saved,
  );
  expect(disallowed.taskVersion).toBe('81:75:000100:no-page');
  expect(disallowed.systemPrompt).not.toContain(pagination.trim());
});

test('unsupported tool, wrong declared source kind and malformed version cannot enable paging', () => {
  const scoped = scopeConversationTask(
    freshConversationTask,
    options([
      tool(conversationToolDeclarations.summaries.id, 'personal_record'),
      tool('non-catalog-generated-tool'),
    ]),
    saved,
  );
  expect(scoped.taskVersion).toBe('81:75:100100:no-page');
  expect(scoped.systemPrompt).not.toContain(pagination.trim());
  for (const taskVersion of [
    '79:75:000000:no-page',
    '79:75:000100:no-page\n',
    '79:90:000100:no-page',
  ]) {
    expect(
      restoreConversationTask({
        taskType: freshConversationTask.taskType,
        taskVersion,
      }),
    ).toBeUndefined();
  }
});

test.each([
  '84-ordered',
  '85-ordered',
  '88-ordered',
  '89-ordered',
  '86p1',
  '87p1',
  '88p1',
  '89p1',
  '88-ordered-p1',
  '89-ordered-p1',
  '75-prefix',
  '84-ordered-prefix',
  '85-ordered-prefix',
  '86p1-prefix',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
])(
  'saved %s and no-page %s profile keep guided/ordered base semantics',
  base => {
    const legacy = restore('79:' + base + ':100100');
    const corrected = restore('79:' + base + ':100100:no-page');
    expect(legacy.systemPrompt).toContain(provenance);
    expect(legacy.systemPrompt).toContain(pagination.trim());
    expect(corrected.systemPrompt).toBe(withoutPagination(legacy.systemPrompt));
    expect(corrected.validateResult).toBe(legacy.validateResult);
    expect(corrected.requiredEvidenceLookupMessages).toBe(
      legacy.requiredEvidenceLookupMessages,
    );
    const offered = [tool(conversationToolDeclarations.summaries.id)];
    expect(guidedLookupTools(corrected, offered)).toEqual(
      guidedLookupTools(legacy, offered),
    );
  },
);

test('fresh scoped record guidance is compact while the original draft identity stays exact', () => {
  const old = restore('79:75:100000');
  const current = restore('80:75:100000');
  expect(old.systemPrompt).toContain(recordFirstResponsePrompt);
  expect(old.systemPrompt).toContain(observedRecordAnswerPolicy);
  expect(current.systemPrompt).not.toContain(recordFirstResponsePrompt);
  expect(current.systemPrompt).not.toContain(observedRecordAnswerPolicy);
  expect(current.systemPrompt.length).toBeLessThan(old.systemPrompt.length);
  for (const obligation of [
    'observed values, units, scope, actual time and context',
    'keep provenance in citations',
    'concrete feasible next step',
    'omit unsupported conclusions and comparisons without caveats',
    'missing or unreliable records, shorter device estimates',
    'Answer explicit limitations with verified facts',
    'conflicts that change the result, operational failures and urgent safety findings',
    'material uncertainty and urgent guidance',
    'missing or failed values are not zero',
    'No routine limitations section',
  ])
    expect(current.systemPrompt).toContain(obligation);
  expect(current.resultSchema).toBe(old.resultSchema);
  expect(current.validateResult).toBe(old.validateResult);
  expect(
    current.createMessages({ request: 'synthetic', evidence: empty }),
  ).toEqual(old.createMessages({ request: 'synthetic', evidence: empty }));
  expect(restore('80:75:000000').systemPrompt).toBe(
    restore('79:75:000000').systemPrompt,
  );
});
