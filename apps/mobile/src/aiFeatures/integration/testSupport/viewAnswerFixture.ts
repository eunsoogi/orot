import { open } from '@op-engineering/op-sqlite';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ToolCall } from '@orot/model-runtime';
import { createAppointmentRepository } from '@orot/storage';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { entryIntentSender } from '../../../ragConversation/entryIntentSender';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { mockDirectPhotoAppState } from '../../../ragConversation/testSupport/mockDirectPhotoAppState';
import { readonlyOpen } from '../../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import * as secureDatabase from '../../../storage/secureDatabase';
import { createSecureOverviewReader } from '../../../storage/secureOverviewReader';
import { openConversationToolLoadStore } from '../../../storage/testSupport/conversationToolLoadFixture';
import { createProtectedNextAppointmentSource } from '../conversationNextAppointment';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createCurrentProtectedOverviewSources } from '../stockProtectedOverviewSources';
import {
  changeSource,
  seedViewRecords,
  viewClock,
  viewFixtures,
} from './viewAnswerRecords';
import { installOverviewMetricBridges } from './overviewMetricBridges';
import { launchFileConversation } from './savedFileConversationFixture';
import type { FileTurnModel } from './selectedFileTurnModels';

/** What the synthetic model answers from a view, and what no store may keep. */
export const viewAnswer = 'Synthetic answer from the view.';
/** The views in the tool definitions of one model request, with their tool. */
export function offeredViews(request: string) {
  const { tools } = JSON.parse(request);
  return (tools as readonly Record<string, any>[]).flatMap(tool => {
    const schema = tool.inputSchema ?? tool.input_schema ?? tool.parameters;
    const names: readonly string[] = schema?.properties?.view?.enum ?? [];
    return names.map(view => ({ tool: tool.name as string, view }));
  });
}

/** When a record of the answer changes. Each point follows a passed check. */
export type ChangePoint = 'model answers' | 'next request' | 'save' | 'write';
type Step = { readonly tool: string; readonly view: string };

/** The app's own Conversation session, service, deletion check, protected
 * Overview reader and storage over one migrated database file. Only opening
 * the encrypted file, the model and the native modules are synthetic. */
export async function viewConversation(kind: FileTurnModel) {
  jest.useFakeTimers({
    now: viewClock,
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'performance',
    ],
  });
  const app = mockDirectPhotoAppState();
  const restoreBridges = installOverviewMetricBridges(
    () => '00000000-0000-4000-8000-000000000001',
  );
  const { f, database, records } = await openConversationToolLoadStore();
  const appointments = createAppointmentRepository(records, database);
  jest.mocked(open).mockImplementation(() => {
    const connection = readonlyOpen(f.filename, () => {});
    return {
      ...connection,
      closeOwnedPhysical: async () => connection.close(),
    } as never;
  });
  const isCurrent = (value: unknown) => value === database;
  jest.mocked(secureDatabase.openLocalStorage).mockResolvedValue(records);
  jest
    .mocked(secureDatabase.openLocalAgentMemoryDatabase)
    .mockResolvedValue(database);
  jest
    .mocked(secureDatabase.isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(isCurrent);
  Object.assign(
    secureDatabase.readIsolatedOverview,
    createSecureOverviewReader(
      async () => {},
      () => database,
      async () => 'synthetic-key',
      'synthetic.sqlite',
    ),
  );
  await seedViewRecords(records);

  let step: Step | undefined;
  let change: { at: ChangePoint; run: () => Promise<unknown> } | undefined;
  let requests: () => number = () => 0;
  let sentAtChange = 0;
  const at = async (point: ChangePoint) => {
    if (change?.at !== point) return;
    const { run } = change;
    change = undefined;
    await run();
    sentAtChange = requests();
  };
  let called = false;
  const launch = async () => {
    const registry = new LocalEvidenceReferenceRegistry();
    const turn = await launchFileConversation(
      kind,
      database,
      {
        registry,
        async onRequest() {
          if (called) await at('model answers');
        },
        reply(index) {
          const request = turn.requests[index]!;
          if (step && !called && turn.toolNames[index]!.includes(step.tool)) {
            called = true;
            const { arguments: extra } = viewFixtures[step.view]!;
            return {
              id: 'call-' + index,
              name: step.tool,
              arguments: forModel(kind, {
                ...(step.tool !== 'local-health-context'
                  ? { query: 'synthetic' }
                  : {}),
                view: step.view,
                ...extra,
              }),
            } as ToolCall;
          }
          const ids = [...request.matchAll(/evidenceIds\\*":\[([^\]]*)\]/gu)]
            .at(-1)?.[1]!
            .match(/e\d+/gu);
          return viewReply(ids?.slice(0, 1) ?? []);
        },
        async ragRunner(options, invocation) {
          const { workflow } = options;
          const outcome = await runRagConversationTurn(
            {
              ...options,
              workflow: {
                ...workflow,
                async revalidateEvidence(references, signal) {
                  const valid = await workflow.revalidateEvidence(
                    references,
                    signal,
                  );
                  if (valid && references.length) await at('next request');
                  return valid;
                },
              },
            },
            invocation,
          );
          await at('save');
          return outcome;
        },
      },
      {
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        ...createCurrentProtectedOverviewSources(database),
        nextAppointmentSource: {
          ...createProtectedNextAppointmentSource(() => true),
          list: () => appointments.list(),
        },
      },
    );
    requests = () => turn.requests.length;
    const { append } = turn.storage;
    jest.spyOn(turn.storage, 'append').mockImplementation(async (...args) => {
      await at('write');
      return append(...args);
    });
    return {
      ...turn,
      registry,
      /** The cited original as the app reads it now, or why it cannot. */
      readCited: async (reference: EvidenceReference) =>
        (await registry.readSource(reference, new AbortController().signal))
          .status,
      /** The composer's send, for a question the model answers from a view. */
      async askView(next?: Step) {
        if (next && !viewFixtures[next.view])
          throw new Error(`No fixture for the view ${next.view}.`);
        step = next;
        called = false;
        const { store } = turn;
        const { activeId } = store.getSnapshot();
        const first = turn.requests.length;
        store.setDraft(activeId, 'What does this view say?');
        await store.send(
          activeId,
          entryIntentSender(store, activeId, turn.service, 'composer'),
        );
        step = undefined;
        return { read: called, requests: turn.requests.slice(first) };
      },
    };
  };
  return {
    database,
    launch,
    /** Deletes or edits one record of the view when the turn reaches a point. */
    changeAt(point: ChangePoint, view: string, how: 'delete' | 'edit') {
      change = { at: point, run: () => changeSource(records, view, how) };
    },
    /** The model requests that started after the change; none if it did not run. */
    sentAfterChange: () => (change ? undefined : requests() - sentAtChange),
    async close() {
      await f.close();
      restoreBridges();
      app.restore();
      jest.useRealTimers();
    },
  };
}

/** Cites what the view returned. A view without evidence supports no claim. */
const viewReply = (citations: readonly string[]) =>
  JSON.stringify({
    type: 'result',
    value: {
      answerKind: citations.length ? 'grounded' : 'conversation',
      answer: viewAnswer,
      a2uiFrames: [],
    },
    citations,
  });

/** A cloud model that takes documents names its period in another form. */
function forModel(
  kind: FileTurnModel,
  { window, ...rest }: Record<string, unknown>,
) {
  if (!window) return rest;
  return kind === 'cloud taking documents'
    ? { ...rest, period: { mode: 'dates', fixedDates: window } }
    : { ...rest, window };
}
