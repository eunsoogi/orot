import { createElement, Profiler, type ReactNode } from 'react';
import { act } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import { captureOverviewAppState } from '../src/routes/overview/testSupport/overviewHeartForegroundFixture';

/** Deliver each edge separately, including the snapshot before background. */
export function captureDisplayTransitions() {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const protect = (available: boolean) =>
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available,
    });
  return {
    ...app,
    lock: () => protect(false),
    unlock: () => protect(true),
    restore() {
      app.restore();
      AppState.currentState = previous;
    },
  };
}

/** Bind before rendering so each component registers against the same phase stream. */
export function installDisplayTransitions() {
  let app: ReturnType<typeof captureDisplayTransitions>;
  beforeEach(() => {
    app = captureDisplayTransitions();
  });
  afterEach(() => app.restore());
  return (check: () => void) => exerciseDisplayTransitions(app, check);
}

export const displayTransitions = [
  'inactive',
  'active',
  'inactive',
  'background',
  'active',
  'lock',
  'unlock',
  'inactive',
  'background',
  'lock',
  'unlock',
  'active',
] as const;

export async function exerciseDisplayTransitions(
  app: Pick<
    ReturnType<typeof captureDisplayTransitions>,
    'move' | 'lock' | 'unlock'
  >,
  assertVisible: (phase: (typeof displayTransitions)[number]) => void,
) {
  for (const phase of displayTransitions) {
    await act(async () => {
      if (phase === 'lock' || phase === 'unlock') app[phase]();
      else app.move(phase);
    });
    assertVisible(phase);
  }
}

/** A single act() can include multiple React commits. Sample each one during
 * the transition so an intermediate loading frame also fails the assertion. */
export function monitorDisplayCommits(content: ReactNode) {
  let check: (() => void) | undefined;
  let observed = 0;
  const onRender = () => {
    if (check) {
      observed++;
      check();
    }
  };
  return {
    tree: createElement(Profiler, { id: 'display', onRender }, content),
    watch(assertVisible: () => void) {
      check = assertVisible;
    },
    stop() {
      check = undefined;
      return observed;
    },
  };
}
