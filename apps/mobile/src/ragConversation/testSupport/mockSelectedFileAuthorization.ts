jest.mock('../conversationSelectedFileAuthorization', () => ({
  conversationSelectedFilePorts: {
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
export {};
