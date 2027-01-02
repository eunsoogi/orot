export function opSqliteMock(libraryPath: string) {
  return {
    databaseLibraryPath: () => libraryPath,
    isSQLCipher: () => true,
    open: jest.fn(),
  };
}
