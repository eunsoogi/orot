import { scopeMutationAfterHealthRead } from './visitScopedMutationModel';
import { act, screen, waitFor } from '@testing-library/react-native';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { closeLocalAgentMemory } from '../../../memory/localAgentMemory';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  syntheticVisitProvider,
  type SyntheticVisitReply,
  type VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { health } from '../../../routes/overview/testSupport/visitReplyScripts';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { settingsOnlyConsent } from './settingsOnlyConsent';
import {
  selectedVisitModel,
  visitQuestionServices,
} from './visitQuestionServices';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import {
  putEarlierAnswers,
  putThreeTopics,
  questionsReply,
  type Artifacts,
  type Fixture,
} from './visitQuestionSaveRecords';
import {
  pressWhenEnabled,
  showGeneratedVisitQuestion,
  type visitSaveSurfaces,
} from './visitQuestionSaveSurface';

/** Generates questions on a real surface over SQLite, saves all of them
 * unedited in one press and reads them back as a new launch does. The model
 * reads three periods, then `earlier` AI answers `searches` times. Only its
 * replies and the native ports are synthetic. The caller mocks secureDatabase. */
export async function saveGeneratedVisitQuestions(input: {
  readonly surface: (typeof visitSaveSurfaces)[number];
  readonly model?: VisitModelKind;
  readonly earlier: number;
  readonly searches?: number;
  /** Evidence numbers that each question cites: 1 to 3 are the periods (sleep,
   * heart rate, symptoms), 4 and later are the earlier AI answers. */
  readonly cites: readonly (readonly number[])[];
  /** Before generation, when only the synthetic records are stored. */
  readonly beforeCreate?: (
    f: Fixture,
    artifacts: Artifacts,
  ) => Promise<unknown>;
  /** While the model answers with the records it read. */
  readonly duringModel?: (f: Fixture) => Promise<unknown>;
  /** Reads after the searches. One that follows a disclosed source needs what
   * the model was sent. */
  readonly reads?: readonly (
    SyntheticVisitReply | ((sent: string) => SyntheticVisitReply)
  )[];
  /** The generated texts, when the usual ones do not fit. */
  readonly texts?: readonly string[];
  /** The reason of every question, when the usual one does not fit. */
  readonly rationale?: string;
  /** How the model asks for the periods. */
  readonly detail?: 'summary' | 'weekly';
  /** After the question is shown and before the save button is pressed. */
  readonly beforeSave?: (f: Fixture) => Promise<unknown>;
  /** After the first press has settled, while the surface is still shown. */
  readonly afterSave?: (shown: {
    readonly f: Fixture;
    readonly save: jest.SpyInstance;
    /** Presses the save button again and waits until the card settled. */
    readonly press: () => Promise<void>;
    /** Unmounts a card and draws it again over the same conversation. */
    readonly redraw: () => Promise<void>;
    readonly emit: ReturnType<typeof installExecutionPhases>;
  }) => Promise<unknown>;
}) {
  const { model = 'account' } = input;
  const f = await visitHealthFixture('sleep');
  const { artifacts, registry, loadSaved, services, runTurn } =
    visitQuestionServices(f);
  await putThreeTopics(f);
  await putEarlierAnswers(artifacts, input.earlier);
  await input.beforeCreate?.(f, artifacts);
  const savedBefore = (await f.records.list('visit_question')).length;

  const save = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(value =>
      saveVisitQuestionRoute(value, async () =>
        require('../../../agent/visitQuestions/localContext'),
      ),
    );
  const search = {
    calls: [{ name: appDataReads.conversation, args: { query: '합성' } }],
  };
  const replies: NonNullable<typeof input.reads>[number][] = [
    {
      calls: [
        health({
          topics: ['sleep', 'measurements', 'symptoms'],
          detail: input.detail ?? 'summary',
        }),
      ],
    },
    ...Array.from({ length: input.searches ?? 1 }, () => search),
    ...(input.reads ?? []),
    questionsReply(input.cites, input.texts, input.rationale),
  ];
  const receive = jest.fn((_offersTools: boolean, wire: unknown) => {
    const next = replies.length > 1 ? replies.shift()! : replies[0]!;
    return typeof next === 'function' ? next(JSON.stringify(wire)) : next;
  });
  const answering = syntheticVisitProvider(model, receive);
  const { duringModel } = input;
  const provider = duringModel
    ? scopeMutationAfterHealthRead(answering, () => duringModel(f))
    : answering;
  const selectedAi = selectedVisitModel(provider, model === 'on-device');
  const access = {
    resolveSelectedAi: async () => selectedAi,
    confirmConsent: async () => true,
    consent: settingsOnlyConsent(),
  };
  const emit = installExecutionPhases();
  let ids = 0;
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => artifacts,
      createId: () => `visit-save-${++ids}`,
      now: () => now,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(event, registry, artifacts, sessionId),
    }),
  });
  let shown: Awaited<ReturnType<typeof showGeneratedVisitQuestion>>;
  try {
    shown = await showGeneratedVisitQuestion(input.surface, {
      ...{ f, store, services, access, loadSaved, runTurn },
      // Questions saved before come first and are selected already.
      select: input.cites.map((_, index) => savedBefore + index),
    });
    const button = shown.saveButton;
    await waitFor(() => expect(screen.getByTestId(button)).toBeEnabled());
    await input.beforeSave?.(f);
    const modelCalls = receive.mock.calls.length;
    const press = async () => {
      await pressWhenEnabled(button);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3000);
      });
    };
    await press();
    if (input.afterSave) {
      const { redraw } = shown;
      await input.afterSave({ f, save, press, redraw, emit });
    } else expect(save).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(modelCalls);
    return {
      rows: await f.records.list('visit_question'),
      restored: await loadSaved(
        f.prepared.appointment.id,
        new LocalEvidenceReferenceRegistry(),
      ),
    };
  } finally {
    await shown!?.unmount();
    store.dispose();
    save.mockRestore();
    await closeLocalAgentMemory();
    f.close();
  }
}
