/* A clear turns Health import off. An import that is still reading Health
 * then must not store what it read, nor a cursor that a later import would
 * continue from instead of starting over. */
let epoch = 0;
let off = false;

/** Call inside the clear's transaction: every later commit waits behind it. */
export function retireHealthImports() {
  epoch++;
  off = true;
}

/** The person chose what to import again, or the clear did not commit. */
export function resumeHealthImports() {
  off = false;
}

export const areHealthImportsOff = () => off;

/** Taken when an import begins. Throws once a clear has retired that import,
 * also when Health import is on again by then. */
export function healthImportLease() {
  const began = epoch;
  return () => {
    if (epoch !== began) throw new Error('The import began before a clear.');
  };
}
