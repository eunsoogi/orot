import {
  bindImageInputPort,
  boundImageInputPort,
  InMemoryFakeLanguageModelProvider,
} from '@orot/model-runtime';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { t } from '../../i18n';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { createDirectPhotoSendAction } from '../directPhotoSendAction';
import { performDirectPhotoSend } from '../performDirectPhotoSend';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';
import { observeConversationGraph } from '../testSupport/observeConversationGraph';

jest.mock('../conversationDirectPhotoPorts');

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

// Use the real composer action and SQLite writer. Only the picker, live account,
// consent witnesses, optional protected file and terminal transport are synthetic.
test.each([
  'approved',
  'legacy',
  'denied',
  'unsupported',
  'unavailable',
  'unregistered',
  'rebound',
  'echo',
  'revoked',
  'cancelled',
  'refused',
] as const)(
  'direct photo delivery owns only the approved display reply (%s)',
  async scenario => {
    const trace = observeConversationGraph();
    const beforeWrite = jest.fn(async () => {});
    const storeDirectPhoto = jest.fn(async () => true);
    const f = await directPhotoComposerFixture({
      granted: scenario !== 'denied',
      supported: scenario !== 'unsupported',
      photoAnswer: scenario === 'echo' ? syntheticDirectJPEG : '합성 설명',
      beforeWrite,
      storeDirectPhoto,
    });
    try {
      const controller = new AbortController();
      const authorization = (await ports.authorization())!;
      const { selected } = authorization;
      const substitute = jest.fn(async () => 'not authorized');
      const refused =
        scenario === 'refused'
          ? setupPhotoSend({ modelId: selected.modelId, safetyRefusal: true })
          : undefined;
      if (refused) {
        jest.mocked(ports.authorization).mockResolvedValueOnce({
          ...authorization,
          selected: refused.input.selected,
        });
      }
      if (scenario === 'unregistered' || scenario === 'rebound') {
        const provider =
          scenario === 'unregistered'
            ? new InMemoryFakeLanguageModelProvider({
                id: 'unlisted-photo-adapter',
              })
            : selected.provider;
        const binding = {
          recipient: selected.recipient,
          destination: 'remote',
          model: selected.modelId,
          send: substitute,
        } as const;
        bindImageInputPort(provider, binding);
        jest.mocked(ports.authorization).mockResolvedValueOnce({
          ...authorization,
          selected: {
            ...selected,
            provider,
            selection: { ...selected.selection, providerId: provider.id },
            option: { ...selected.option, provider },
          },
        });
      }
      if (scenario === 'unavailable') {
        jest.mocked(ports.authorization).mockResolvedValueOnce({
          ...authorization,
          selected: {
            ...selected,
            option: {
              ...selected.option,
              availability: { status: 'unavailable', message: 'offline' },
            },
          },
        });
      }
      if (scenario === 'approved') {
        const grant = await ports.grant(selected, controller.signal);
        jest
          .mocked(ports.grant)
          .mockResolvedValueOnce({ ...grant!, retainAuthoredCaption: true });
      }
      if (scenario === 'revoked') {
        const start = f.start.getMockImplementation()!;
        f.start.mockImplementationOnce(async (...args) => {
          await start(...args);
          f.retire();
        });
      }
      if (scenario === 'cancelled') {
        f.start.mockImplementationOnce(async () => controller.abort());
      }
      const sessionId = f.session().id;
      jest.mocked(ports.grant).mockClear();
      const caption = '합성 질문';
      f.store.setDraft(sessionId, caption);
      const current = () => !controller.signal.aborted;
      const setState = jest.fn();
      const action = createDirectPhotoSendAction({
        owns: current,
        giveBack: () => false,
        showInterruption: () => {},
      });
      controller.signal.addEventListener('abort', () =>
        action.controller.abort(),
      );
      await performDirectPhotoSend({
        action,
        sessionId,
        ports,
        store: f.store,
        images: [syntheticDirectJPEG],
        current,
        visible: current,
        setState,
        retired: jest.fn(),
      });
      const saved = await conversationSavedHistoryDisplayOption(
        async () => f.storage,
      )('selected', 0, new AbortController().signal);
      const delivered = scenario === 'approved' || scenario === 'legacy';
      const started =
        delivered ||
        scenario === 'echo' ||
        scenario === 'revoked' ||
        scenario === 'cancelled' ||
        scenario === 'refused';
      expect(ports.grant).toHaveBeenCalledTimes(
        started || scenario === 'denied' ? 1 : 0,
      );
      expect(trace.graph).toHaveBeenCalledTimes(started ? 1 : 0);
      if (refused) {
        expect(refused.startPhotoResponse).toHaveBeenCalledTimes(1);
        expect(refused.ordinaryStart).not.toHaveBeenCalled();
        expect(setState).toHaveBeenLastCalledWith({
          images: [syntheticDirectJPEG],
          message: t('ragConversation.photo.imageUnavailable'),
        });
      }
      expect(f.start).toHaveBeenCalledTimes(started && !refused ? 1 : 0);
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(substitute).not.toHaveBeenCalled();
      expect(beforeWrite).toHaveBeenCalledTimes(delivered ? 1 : 0);
      expect(storeDirectPhoto).toHaveBeenCalledTimes(delivered ? 1 : 0);
      expect(saved.rows).toHaveLength(delivered ? 1 : 0);
      if (delivered) {
        expect(saved.rows[0]).toMatchObject({
          answer: '합성 설명',
          directPhoto: true,
          question: scenario === 'approved' ? caption : '',
        });
        expect(JSON.stringify(saved.rows)).not.toContain(syntheticDirectJPEG);
        expect(
          await f.storage.readProtectedPromptHistory(
            'selected',
            0,
            [saved.rows[0]!.id],
            controller.signal,
          ),
        ).toEqual([]);
        expect(f.start.mock.invocationCallOrder[0]).toBeLessThan(
          beforeWrite.mock.invocationCallOrder[0]!,
        );
        expect(beforeWrite.mock.invocationCallOrder[0]).toBeLessThan(
          storeDirectPhoto.mock.invocationCallOrder[0]!,
        );
        trace.expectRoute(
          ['prepare_photos', 'admit', 'analyze'],
          'orot-image-input',
        );
        expect(boundImageInputPort(selected.provider)).toMatchObject({
          model: selected.modelId,
          destination: 'remote',
        });
        expect(trace.model.mock.invocationCallOrder[0]).toBeLessThan(
          f.start.mock.invocationCallOrder[0]!,
        );
      } else if (!started) {
        expect(trace.model).not.toHaveBeenCalled();
      }
    } finally {
      f.close();
    }
  },
);
