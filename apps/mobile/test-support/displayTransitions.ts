import { createElement, Profiler, type ReactNode } from 'react';
import { act, type screen } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter, StyleSheet } from 'react-native';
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
export function monitorDisplayCommits(content: ReactNode = null) {
  let check: (() => void) | undefined;
  let observed = 0;
  const onRender = () => {
    if (check) {
      observed++;
      check();
    }
  };
  const wrap = (child: ReactNode) =>
    createElement(Profiler, { id: 'display', onRender }, child);
  return {
    tree: wrap(content),
    wrapper: ({ children }: { children: ReactNode }) => wrap(children),
    watch(assertVisible: () => void) {
      check = assertVisible;
    },
    stop() {
      check = undefined;
      return observed;
    },
  };
}

type Button = ReturnType<typeof screen.getByRole>;

// A press target can stay enabled while its inner capsule or text is dimmed.
function buttonPaint(node: Button): unknown {
  return [
    StyleSheet.flatten(node.props.style),
    node.props.accessibilityLabel,
    node.props.accessibilityHint,
    ...node.children.map(child =>
      typeof child === 'string' ? child : buttonPaint(child),
    ),
  ];
}

/** Capture the enabled appearance before the first inactive snapshot. */
export function captureEnabledButton(getButton: () => Button) {
  const original = getButton();
  const paint = buttonPaint(original);
  return () => {
    const button = getButton();
    expect(button).toBe(original);
    expect(button).toBeVisible();
    expect(button).toBeEnabled();
    expect(button.props.accessibilityState?.busy).not.toBe(true);
    expect(buttonPaint(button)).toEqual(paint);
  };
}
