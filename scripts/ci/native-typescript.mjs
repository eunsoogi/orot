import { API, ModuleKind } from '@typescript/native/sync';
import { ScriptTarget } from '@typescript/native/ast';

export function withNativeCompiler(read) {
  const compiler = new API();
  try {
    return read(compiler);
  } finally {
    compiler.close();
  }
}

export function transpileNativeModule(source, fileName) {
  return withNativeCompiler((compiler) =>
    compiler.transpileModule(source, {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
      fileName,
      reportDiagnostics: true,
    }),
  );
}
