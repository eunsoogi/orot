#import "OwnedSentPhotoGroupDatabase.h"

NS_ASSUME_NONNULL_BEGIN

/// Private adapter for the original React runtime's canonical SQLite owner.
/// The caller must provide the native photo admission lock, not a JS callback.
@interface OrotCanonicalOwnedSentPhotoConnection : NSObject <OrotOwnedSentPhotoConnection>
- (nullable instancetype)initWithModuleRegistry:(id)registry
                                     commitGate:(BOOL (^)(BOOL (^finalize)(void)))commitGate
    NS_SWIFT_NAME(init(moduleRegistry:commitGate:));
- (instancetype)init NS_UNAVAILABLE;
@property(nonatomic, readonly, getter=isOpen) BOOL open;
- (nullable NSNumber *)verifiedGenerationForSession:(NSString *)session version:(int64_t)version
    NS_SWIFT_NAME(verifiedGeneration(session:version:));
- (nullable NSString *)verifiedPhotoSendActivationForSelectionKey:(NSString *)selectionKey
    NS_SWIFT_NAME(verifiedPhotoSendActivation(selectionKey:));
@end

NS_ASSUME_NONNULL_END
