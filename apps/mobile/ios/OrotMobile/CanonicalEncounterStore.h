#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Native only. The originating module registry selects the existing driver
// instance, and only a completed canonical bootstrap can supply this owner.
@interface OrotCanonicalEncounterStore : NSObject
- (nullable instancetype)initWithModuleRegistry:(id)moduleRegistry;
@property(nonatomic, readonly, getter=isOpen) BOOL open;
// Never export an arbitrary query or a JS-supplied string as share content.
- (BOOL)withSavedMemory:(NSString *)identifier
               revision:(NSString *)revision
                inspect:(BOOL(NS_NOESCAPE ^)(NSString *))inspect
    NS_SWIFT_NAME(withSavedMemory(id:revision:inspect:));
- (BOOL)withSource:(NSString *)source
            offset:(NSInteger)offset
           inspect:(BOOL(NS_NOESCAPE ^)(NSDictionary<NSString *, id> *))inspect
    NS_SWIFT_NAME(withPage(source:offset:inspect:));
// A dedicated read of the committed answer, never an arbitrary export file or SQL request.
- (BOOL)withConversationMaterial:(NSString *)identifier
                         inspect:(BOOL(NS_NOESCAPE ^)(NSString *))inspect
    NS_SWIFT_NAME(withConversationMaterial(id:inspect:));
// Publish an already prepared attachment only for the exact live committed reply.
- (BOOL)withStoredPhotoReply:(NSString *)reply
                     session:(NSString *)session
                     version:(NSInteger)version
                     publish:(BOOL(NS_NOESCAPE ^)(void))publish
    NS_SWIFT_NAME(withStoredPhotoReply(reply:session:version:publish:));
// Hold competing database writers out while the exact cleanup claim is used.
- (BOOL)withPendingConversationPhotoCleanup:(NSString *)source
                                    discard:(BOOL(NS_NOESCAPE ^)(void))discard
    NS_SWIFT_NAME(withPendingConversationPhotoCleanup(source:discard:));
@end

NS_ASSUME_NONNULL_END
