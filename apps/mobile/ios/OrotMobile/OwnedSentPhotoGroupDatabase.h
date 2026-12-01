#import <Foundation/Foundation.h>

#include <stdint.h>

struct sqlite3;

NS_ASSUME_NONNULL_BEGIN

/// The implementation captures one canonical owner. The write fence owns
/// transaction control and serializes its final current check with retirement.
@protocol OrotOwnedSentPhotoConnection <NSObject>
- (BOOL)withPhotoRead:(BOOL (^)(struct sqlite3 *))read;
- (BOOL)withPhotoWrite:(BOOL (^)(struct sqlite3 *))write current:(BOOL (^)(void))current;
@end

@interface OrotOwnedSentPhotoGroupReceipt : NSObject
@property(nonatomic, copy, readonly) NSString *reply;
@property(nonatomic, copy, readonly) NSString *session;
@property(nonatomic, copy, readonly) NSString *enrollment;
@property(nonatomic, copy, readonly) NSString *writer;
@property(nonatomic, readonly) int64_t version;
@property(nonatomic, readonly) int64_t generation;
@property(nonatomic, readonly) int64_t expires;
@property(nonatomic, copy, readonly) NSArray<NSString *> *files;
- (instancetype)initWithReply:(NSString *)reply
                      session:(NSString *)session
                   enrollment:(NSString *)enrollment
                       writer:(NSString *)writer
                      version:(int64_t)version
                   generation:(int64_t)generation
                      expires:(int64_t)expires
                        files:(NSArray<NSString *> *)files
    NS_SWIFT_NAME(init(reply:session:enrollment:writer:version:generation:expires:files:));
- (instancetype)init NS_UNAVAILABLE;
@end

typedef NS_ENUM(NSInteger, OrotOwnedSentPhotoMutation) {
    OrotOwnedSentPhotoMutationReserve,
    OrotOwnedSentPhotoMutationClaim,
    OrotOwnedSentPhotoMutationAdopt,
};

/// Private native composition only. No React export, path or key is accepted.
@interface OrotOwnedSentPhotoGroupDatabase : NSObject
- (instancetype)initWithConnection:(id<OrotOwnedSentPhotoConnection>)connection
    NS_SWIFT_NAME(init(connection:));
- (instancetype)init NS_UNAVAILABLE;
- (BOOL)installSchemaWhileCurrent:(BOOL (^)(void))current NS_SWIFT_NAME(installSchema(current:));
- (BOOL)mutate:(OrotOwnedSentPhotoMutation)mutation
       receipt:(OrotOwnedSentPhotoGroupReceipt *)receipt
           now:(int64_t)now
       current:(BOOL (^)(void))current NS_SWIFT_NAME(mutate(_:receipt:now:current:));
- (BOOL)ownsStagingReceipt:(OrotOwnedSentPhotoGroupReceipt *)receipt NS_SWIFT_NAME(ownsStaging(_:));
- (nullable OrotOwnedSentPhotoGroupReceipt *)readCommittedReply:(NSString *)reply
                                                     enrollment:(NSString *)enrollment
    NS_SWIFT_NAME(readCommitted(reply:enrollment:));
- (BOOL)retirePendingAt:(int64_t)now
      revokedEnrollment:(nullable NSString *)enrollment
                current:(BOOL (^)(void))current
    NS_SWIFT_NAME(retirePending(now:revokedEnrollment:current:));
- (nullable NSString *)nextCleanupFile NS_SWIFT_NAME(nextCleanupFile());
- (BOOL)confirmsCleanupFile:(NSString *)file NS_SWIFT_NAME(confirmsCleanup(file:));
- (BOOL)finishCleanupFile:(NSString *)file
                  current:(BOOL (^)(void))current NS_SWIFT_NAME(finishCleanup(file:current:));
@end

NS_ASSUME_NONNULL_END
