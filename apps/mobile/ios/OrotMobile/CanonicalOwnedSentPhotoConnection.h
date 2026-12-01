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
- (nullable NSNumber *)verifiedGenerationForSession:(NSString *)session
                                            version:(int64_t)version
    NS_SWIFT_NAME(verifiedGeneration(session:version:));
- (nullable NSString *)verifiedPhotoSendActivationForSelectionKey:(NSString *)selectionKey
    NS_SWIFT_NAME(verifiedPhotoSendActivation(selectionKey:));
- (nullable NSString *)photoEnrollmentForSelectionKey:(NSString *)selectionKey
    NS_SWIFT_NAME(photoEnrollment(selectionKey:));
- (BOOL)persistPhotoEnrollmentForSelectionKey:(NSString *)selectionKey
                                   activation:(NSString *)activation
                                   generation:(NSString *)generation
                                      current:(BOOL (^)(void))current
    NS_SWIFT_NAME(persistEnrollment(selectionKey:activation:generation:current:));
- (BOOL)revokePhotoEnrollment:(NSString *)generation
                      current:(BOOL (^)(void))current
    NS_SWIFT_NAME(revokeEnrollment(generation:current:));
+ (nullable id)photoPickerForRegistry:(id)registry NS_SWIFT_NAME(photoPicker(registry:));
- (nullable NSArray<NSString *> *)photoMembersForSession:(NSString *)session
                                                 version:(int64_t)version
                                              generation:(int64_t)generation
                                              enrollment:(NSString *)enrollment
    NS_SWIFT_NAME(photoMembers(session:version:generation:enrollment:));
@end

NS_ASSUME_NONNULL_END
