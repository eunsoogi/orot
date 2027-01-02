// The opt-in test environment loads only the real host compiler ESM modules.
// App modules, mocks and transforms remain managed by Jest.
declare const __OROT_NATIVE_TYPESCRIPT__: {
  readonly ast: typeof import('@typescript/native/ast');
  readonly native: typeof import('@typescript/native/sync');
};

if (typeof __OROT_NATIVE_TYPESCRIPT__ === 'undefined') {
  throw new Error(
    'Native TypeScript tests must use nativeTypeScriptEnvironment.',
  );
}

export const { ast } = __OROT_NATIVE_TYPESCRIPT__;
const { native } = __OROT_NATIVE_TYPESCRIPT__;

export type NativeCompiler = InstanceType<typeof native.API>;
export const createNativeCompiler = () => new native.API();

export function withNativeCompiler<T>(
  read: (compiler: NativeCompiler) => T,
): T {
  const compiler = createNativeCompiler();
  try {
    return read(compiler);
  } finally {
    compiler.close();
  }
}

export function withNativeSource<T>(
  compiler: NativeCompiler,
  file: string,
  source: string,
  read: (parsed: import('@typescript/native/ast').SourceFile) => T,
): T {
  const lease = compiler.createSourceFile(file, source, {
    scriptKind: file.endsWith('x') ? ast.ScriptKind.TSX : ast.ScriptKind.TS,
  });
  try {
    return read(lease.sourceFile);
  } finally {
    lease.dispose();
  }
}

export function transpileHostModule(source: string): string {
  return withNativeCompiler(
    compiler =>
      compiler.transpileModule(source, {
        compilerOptions: {
          module: native.ModuleKind.CommonJS,
          target: ast.ScriptTarget.ES2022,
        },
      }).outputText,
  );
}
