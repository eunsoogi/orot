import { runDefaultPublicSearch } from '../../aiFeatures/integration/defaultPublicSearch';
import { createPublicWebEvidence } from '../../aiFeatures/integration/publicWebEvidence';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { conversationA2UICatalog } from '../conversationA2UI';
import type {
  createConversationSessions,
  ConversationSender,
} from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { syntheticPublicLayoutPlan } from './syntheticPublicLayoutPlan';
import { fixture } from './conversationEnvelopeFixtures';
import { useConversationPresentationSnapshot } from '../useConversationPresentationSnapshot';

export const prompt = '준비물을 실내와 야외의 두 개 탭으로 정리해 줘.';
const intro = '준비물';
export const first = ['실내', '물병', '수건', '갈아입을 옷'];
export const second = ['야외', '모자', '방수 가방', '휴대용 조명'];
const answer = [intro, ...first, ...second].join('\n');

const frames = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [
        { id: 'root', component: 'Column', children: ['intro', 'tabs'] },
        { id: 'intro', component: 'Text', text: intro },
        {
          id: 'tabs',
          component: 'Tabs',
          tabs: [
            { title: first[0], child: 'first' },
            { title: second[0], child: 'second' },
          ],
        },
        ...(
          [
            ['first', first.slice(1)],
            ['second', second.slice(1)],
          ] as const
        ).flatMap(([id, items]) => {
          const children = items.map((_, index) => id + index);
          return [
            { id, component: 'List', children },
            ...items.map((text, index) => ({
              id: children[index],
              component: 'Text',
              text,
            })),
          ];
        }),
      ],
    },
  },
];

export function PublicTranscript({
  store,
}: {
  store: ReturnType<typeof createConversationSessions>;
}) {
  const snapshot = useConversationPresentationSnapshot(store);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  return (
    <NavigationMotionContext.Provider value>
      <ConversationTranscriptMessages
        messages={session?.messages ?? []}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={jest.fn()}
        messageProps={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
      />
    </NavigationMotionContext.Provider>
  );
}

/** Keep lookup under the session's abort signal, including when the provider ignores Stop. */
export function publicPlanTurn(
  mode: 'valid' | 'missing frames' | 'wrong order' | 'unknown citation',
) {
  const local = fixture();
  const plans: ReturnType<typeof syntheticPublicLayoutPlan>[] = [];
  let runId = 0;
  const statuses: string[] = [];
  const webSetup = publicEvidenceFixture();
  const web = createPublicWebEvidence(webSetup);
  if (!web) throw new Error('Expected stock public evidence tool');

  const send: ConversationSender = async (
    question,
    previousMessages,
    signal,
  ) => {
    if (!signal) throw new Error('Missing session signal');
    const search = await runDefaultPublicSearch({
      tool: web.tool,
      operationRunId: 'synthetic-public-a2ui-' + ++runId,
      request: question,
      signal,
    });
    statuses.push(search.status);
    if (search.status === 'cancelled')
      return { status: 'failure', kind: 'cancelled' };
    if (search.status !== 'success')
      throw new Error('Expected synthetic search');
    const evidence = search.batch.items[0];
    if (!evidence)
      throw new Error('Expected real public-web evidence identity');
    const plan = syntheticPublicLayoutPlan(
      JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer:
            mode === 'wrong order'
              ? [intro, ...second, ...first].join('\n')
              : answer,
          ...(mode === 'missing frames' ? {} : { a2uiFrames: frames }),
        },
        citations: [
          mode === 'unknown citation'
            ? 'outside-current-search'
            : evidence.evidenceId,
        ],
      }),
    );

    plans.push(plan);
    return runRagConversationTurn(
      {
        ...local.options,
        question,
        previousMessages,
        publicEvidence: search.batch,
        loadCurrentEvidence: async () => ({
          batch: { items: [], coverage: [], conflicts: [] },
          chunks: [],
        }),
        workflow: {
          ...local.options.workflow,
          provider: plan.provider,
          execution: {
            ...local.options.workflow.execution,
            providerId: plan.provider.id,
            modelId: plan.provider.id,
          },
        },
      },
      { signal },
    );
  };
  return { send, webSetup, web, plans, statuses, local };
}
