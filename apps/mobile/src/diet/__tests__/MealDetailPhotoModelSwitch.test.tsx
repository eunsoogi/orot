import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DietMenuAnalysisContext } from '../dietMenuAnalysisPorts';
import { createDietSession } from '../dietSession';
import { MealDetailPhotoMenuAction } from '../MealDetailPhotoMenuAction';
import type { MealMenuRecognitionGate } from '../mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import { useDietMenuFind } from '../useDietMenuFind';

async function mount(first: MealMenuRecognitionGate) {
  const ports = fakeDietMenuAnalysis({ gate: first });
  let notify: () => void = () => undefined;
  ports.subscribeModel.mockImplementation(listener => {
    notify = () => {
      listener();
    };
    return () => {
      notify = () => undefined;
    };
  });
  const session = createDietSession('2026-12-07');
  const actions = {
    push: jest.fn(),
    replace: jest.fn(),
    onBack: jest.fn(),
    onHome: jest.fn(),
  };
  function Detail() {
    const find = useDietMenuFind({ mealId: 'synthetic', actions, session });
    return (
      <MealDetailPhotoMenuAction
        disabled={find.opening}
        hasPhotos
        state={find.state}
        onFind={() => {
          find.find().catch(() => undefined);
        }}
        onSettings={jest.fn()}
      />
    );
  }
  await render(
    <DietMenuAnalysisContext.Provider value={() => ports}>
      <Detail />
    </DietMenuAnalysisContext.Provider>,
  );
  return {
    actions,
    ports,
    session,
    announce: () => notify(),
  };
}

function hold() {
  let resolve: (gate: MealMenuRecognitionGate) => void = () => undefined;
  const promise = new Promise<MealMenuRecognitionGate>(end => {
    resolve = end;
  });
  return { promise, end: (gate: MealMenuRecognitionGate) => resolve(gate) };
}

test('an open photo explanation shows checking, then only the newest selection result', async () => {
  const f = await mount({ status: 'unavailable' });
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  const hint = () => screen.getByTestId('diet-menu-find-hint');
  expect(hint()).toHaveTextContent(/지금은 선택한 모델/);
  const retired = hold();
  const latest = hold();
  f.ports.check
    .mockReturnValueOnce(retired.promise)
    .mockReturnValueOnce(latest.promise);
  await act(async () => f.announce());
  expect(hint()).toHaveTextContent(/확인하고 있어요/);
  await act(async () => f.announce());
  await act(async () => retired.end(passedGate()));
  expect(hint()).toHaveTextContent(/확인하고 있어요/);
  await act(async () => latest.end({ status: 'unsupported' }));
  expect(hint()).toHaveTextContent(/사진 분석을 지원하지 않아요/);
  expect(f.actions.push).not.toHaveBeenCalled();
});

test('switching model during an explicit tap cannot open analysis from its retired result', async () => {
  const f = await mount(passedGate());
  const tapped = hold();
  f.ports.check
    .mockReturnValueOnce(tapped.promise)
    .mockResolvedValueOnce({ status: 'unavailable' });
  await fireEvent.press(screen.getByTestId('diet-meal-ai-menu'));
  await act(async () => f.announce());
  await act(async () => tapped.end(passedGate()));
  expect(f.actions.push).not.toHaveBeenCalled();
  expect(f.session.getState().analysis).toBeNull();
  expect(f.ports.run).not.toHaveBeenCalled();
  expect(f.ports.check).toHaveBeenCalledTimes(3);
});
