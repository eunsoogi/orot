import type {
  DietMenuAnalysisPorts,
  DietMenuAnalysisRunInput,
} from '../dietMenuAnalysisPorts';
import type {
  MealMenuRecognitionGate,
  MealMenuRecognitionTrigger,
  SupportedPhotoInput,
} from '../mealMenuRecognitionGate';
import type { MealMenuRecognitionRun } from '../mealMenuRecognition';
import { fakePhotoInput } from './mealMenuRecognitionTestSupport';

type Fake = jest.Mocked<DietMenuAnalysisPorts>;

/**
 * Menu analysis ports for screen tests. By default automatic analysis is off, so the 식단
 * screens behave as before #3249 unless a test opts in.
 */
export function fakeDietMenuAnalysis(
  options: {
    readonly gate?: MealMenuRecognitionGate;
    readonly run?: MealMenuRecognitionRun;
    readonly automatic?: boolean;
  } = {},
): Fake {
  const gate: MealMenuRecognitionGate = options.gate ?? { status: 'disabled' };
  const run: MealMenuRecognitionRun = options.run ?? {
    status: 'finished',
    outcomes: [],
  };
  return {
    check: jest.fn(async (_trigger: MealMenuRecognitionTrigger) => gate),
    run: jest.fn(async (_input: DietMenuAnalysisRunInput) => run),
    automatic: jest.fn(async () => options.automatic ?? false),
    setAutomatic: jest.fn(async (_on: boolean) => undefined),
    subscribeModel: jest.fn((_listener: () => void) => () => undefined),
  };
}

/** A gate that found the shared fake model, with its consent unless a test says so. */
export function passedGate<
  Status extends 'ready' | 'consent_required' = 'ready',
>(
  status: Status = 'ready' as Status,
): { readonly status: Status; readonly input: SupportedPhotoInput } {
  const { input } = fakePhotoInput(() => ({
    status: 'failed',
    reason: 'unavailable',
  }));
  return { status, input };
}

/** Ports whose run only ends when the test says so, and which keep the signal it got. */
export function pendingRun() {
  let end: (run: MealMenuRecognitionRun) => void = () => undefined;
  let signal: AbortSignal | null = null;
  const analysis = fakeDietMenuAnalysis();
  analysis.run.mockImplementation(
    input =>
      new Promise(resolve => {
        signal = input.signal;
        end = resolve;
      }),
  );
  return {
    analysis,
    end: (run: MealMenuRecognitionRun) => end(run),
    signal: () => signal,
  };
}
