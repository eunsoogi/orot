// Only the host compiler dependency is loaded by Node. Jest 29's CommonJS
// runtime cannot load its published ESM entry points; app modules remain under Jest.
declare const __filename: string;
declare const process: {
  getBuiltinModule(name: 'node:module'): {
    createRequire(filename: string): (specifier: string) => unknown;
  };
};

const hostRequire = process
  .getBuiltinModule('node:module')
  .createRequire(__filename);
export const ast = hostRequire(
  '@typescript/native/ast',
) as typeof import('@typescript/native/ast');
const native = hostRequire(
  '@typescript/native/sync',
) as typeof import('@typescript/native/sync');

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
