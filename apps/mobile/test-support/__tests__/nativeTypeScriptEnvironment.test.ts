/** @jest-environment ./test-support/nativeTypeScriptEnvironment.cjs */

import { NativeModules } from 'react-native';
import {
  ast,
  createNativeCompiler,
  withNativeCompiler,
  withNativeSource,
  type NativeCompiler,
} from '../nativeTypeScript';

declare const __OROT_NATIVE_TYPESCRIPT__: {
  readonly ast: typeof import('@typescript/native/ast');
  readonly native: typeof import('@typescript/native/sync');
};

test('only the official compiler modules are provided by the host environment', () => {
  expect(Object.keys(__OROT_NATIVE_TYPESCRIPT__).sort()).toEqual([
    'ast',
    'native',
  ]);
  expect(Object.isFrozen(__OROT_NATIVE_TYPESCRIPT__)).toBe(true);
  expect(ast).toBe(__OROT_NATIVE_TYPESCRIPT__.ast);
  const compiler = createNativeCompiler();
  try {
    expect(compiler).toBeInstanceOf(__OROT_NATIVE_TYPESCRIPT__.native.API);
    expect(
      withNativeSource(
        compiler,
        'fixture.tsx',
        'export const X=<View/>;',
        file => ({ text: file.getText(), kind: file.kind }),
      ),
    ).toEqual({
      text: 'export const X=<View/>;',
      kind: ast.SyntaxKind.SourceFile,
    });
    // Actual registered setup mock remains in the ordinary Jest registry.
    expect(
      jest.isMockFunction(
        NativeModules.AppointmentReminderModule.readSelection,
      ),
    ).toBe(true);
  } finally {
    compiler.close();
  }
});

test('compiler and source leases close after reader errors', () => {
  const failure = new Error('synthetic reader error');
  let closedCompiler: NativeCompiler | undefined;
  expect(() =>
    withNativeCompiler(compiler => {
      closedCompiler = compiler;
      return withNativeSource(compiler, 'fixture.ts', 'const value=1;', () => {
        throw failure;
      });
    }),
  ).toThrow(failure);
  expect(closedCompiler).toBeDefined();
  expect(() =>
    closedCompiler!.createSourceFile('after.ts', 'const after=1;'),
  ).toThrow(/closed/i);

  const compiler = createNativeCompiler();
  let releasedSource: import('@typescript/native/ast').SourceFile | undefined;
  try {
    expect(() =>
      withNativeSource(compiler, 'fixture.ts', 'const value=1;', parsed => {
        releasedSource = parsed;
        throw failure;
      }),
    ).toThrow(failure);
    expect(releasedSource).toBeDefined();
    // The published API cannot retain a source whose independent remote lease was released.
    expect(() => compiler.retainSourceFile(releasedSource!)).toThrow(
      /not available/i,
    );
  } finally {
    compiler.close();
  }
});
