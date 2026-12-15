export function opSqliteMock(libraryPath: string) {
  return {
    IOS_LIBRARY_PATH: libraryPath,
    isSQLCipher: () => true,
    open: jest.fn(),
  };
}
