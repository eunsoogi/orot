import { act, render, screen } from '@testing-library/react-native';
import { readMeal } from '@orot/storage';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import {
  createDietMenuAnalysisPorts,
  type DietMenuAnalysisPorts,
} from '../dietMenuAnalysisPorts';
import { createDietRepository } from '../dietRepository';
import {
  createDietSession,
  type DietMenuAnalysisRequest,
} from '../dietSession';
import { runMealMenuRecognition } from '../mealMenuRecognition';
import type { SupportedPhotoInput } from '../mealMenuRecognitionGate';
import { fakeDietMenuAnalysis } from './dietMenuAnalysisSupport';
import { DietProviders } from './dietScreenSupport';
import { fakeNative } from './dietTestSupport';
import type { MealPhotoAdapter } from './mealPhotoAdapters';
import {
  cleanJpeg,
  consentTo,
  fakePhotoInput,
  lookupFixture,
} from './mealMenuRecognitionTestSupport';

export type Leave = 'inactive' | 'background' | 'lock';

/** The analysis screen over the real engine and database, with app switches and locks. */
export async function mealMenuPauseFixture() {
  const f = await lookupFixture();
  const app = captureDisplayTransitions();
  let readable = true;
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => readable,
  });
  const { photos } = await f.addMeal('meal', { photos: 7 });
  const order = new Map(photos.map(photo => [photo.id, photo.order]));
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (!readable) throw new Error('Protected data is unavailable.');
    return ids.map(id => cleanJpeg(order.get(id)!));
  });
  const actions = {
    push: jest.fn(() => null),
    replace: jest.fn(() => null),
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
  };
  const session = createDietSession('2026-12-07');
  const camera = fakeNative();
  const repository = createDietRepository(
    async () => f.database,
    camera.native,
  );

  async function open(
    analysis: DietMenuAnalysisPorts,
    input: SupportedPhotoInput,
    change: Partial<DietMenuAnalysisRequest> = {},
  ) {
    session.update({
      analysis: {
        mealIds: ['meal'],
        trigger: 'manual',
        next: 'detail',
        gate: { status: 'ready', input },
        ...change,
      },
    });
    await render(
      <DietProviders
        repository={repository}
        session={session}
        analysis={analysis}
      >
        <DietMenuAnalysisRoute actions={actions} />
      </DietProviders>,
    );
  }

  /** The app's own ports over one photo model, with the person's agreement recorded. */
  async function agreedModel(
    adapter: MealPhotoAdapter,
    isCurrent: () => boolean = () => true,
  ) {
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => adapter.selected,
      setting: f.setting,
      consent: f.consent,
      store: f.store,
      photos: f.photoSource,
      fence: () => isCurrent,
      subscribeModel: () => () => undefined,
    });
    const gate = await ports.check('manual');
    if (!('input' in gate)) throw new Error(gate.status);
    await consentTo(f.consent, gate.input);
    return {
      ports,
      input: gate.input,
      /** Photo numbers of every request that reached the model's transport. */
      sent: () => adapter.submitted().map(request => numbers(request.photos)),
    };
  }

  /** One synthetic model whose answers the test releases one by one. */
  async function openHeld(change?: Partial<DietMenuAnalysisRequest>) {
    const answers: ((reply: ConversationPhotoReply) => void)[] = [];
    const photo = fakePhotoInput(
      () => new Promise(resolve => answers.push(resolve)),
    );
    await consentTo(f.consent, photo.input);
    const analysis = fakeDietMenuAnalysis();
    analysis.run.mockImplementation(input =>
      runMealMenuRecognition({
        ...input,
        consent: f.consent,
        store: f.store,
        photos: f.photoSource,
        isCurrent: () => true,
      }),
    );
    await open(analysis, photo.input, change);
    return {
      /** Photo numbers of every request so far. */
      sent: () =>
        photo.send.mock.calls.map(([call]) => numbers(call.jpegBase64s)),
      answer: (reply: ConversationPhotoReply) =>
        act(async () => answers[photo.send.mock.calls.length - 1]!(reply)),
    };
  }

  /** Leaves without waiting for the work this wakes up. */
  const leaveNow = (how: Leave) => {
    app.move('inactive');
    if (how === 'inactive') return;
    if (how === 'lock') {
      readable = false;
      app.lock();
    }
    app.move('background');
  };

  return {
    ...f,
    camera,
    /** Whether protected files can be read now, as while the device is unlocked. */
    readable: () => readable,
    actions,
    repository,
    session,
    open,
    openHeld,
    agreedModel,
    leaveNow,
    leave: (how: Leave) => act(async () => leaveNow(how)),
    comeBack: () =>
      act(async () => {
        app.move('inactive');
        if (!readable) {
          readable = true;
          app.unlock();
        }
        app.move('active');
      }),
    names: async () =>
      (await readMeal(f.database, 'meal'))!.meal.menuItems.map(
        item => item.name,
      ),
    expectOpen() {
      expect(actions.onBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('diet-analysis-skip')).toBeVisible();
    },
    end() {
      scene.restore();
      app.restore();
      f.close();
    },
  };
}

const known = Array.from({ length: 7 }, (_, index) => cleanJpeg(index));
export const numbers = (jpegs: readonly string[]) =>
  jpegs.map(jpeg => known.indexOf(jpeg));
