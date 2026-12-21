/** Session options of a photo or file turn sent from the composer. */
export interface DirectPhotoSessionOptions {
  readonly writeDirectPhotoReply?: ReturnType<
    typeof import('../storage/conversationDirectPhotoReplies').createDirectPhotoReplyWriter
  >;
  readonly storeDirectPhoto?: import('./conversationStoredPhotos').StoreDirectPhoto;
  /** The typed turn's tools for a photo or file turn. A port that cannot
   * continue a turn without resending its original never uses them. */
  readonly mediaTools?: import('../aiFeatures/integration/conversationMediaToolSource').ConversationMediaToolSource;
}
