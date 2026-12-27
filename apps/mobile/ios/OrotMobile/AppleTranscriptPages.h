#pragma once
#import <Foundation/Foundation.h>
#import <React/RCTEventEmitter.h>

NS_ASSUME_NONNULL_BEGIN

// Written before React can receive a scene or protected-data transition.
FOUNDATION_EXPORT void OrotSetAppleTranscriptProtected(BOOL available);

FOUNDATION_EXPORT NSString *OrotAppleProtectionEpoch(void);

@interface OrotAppleTranscriptPages : RCTEventEmitter
// `use` holds a value of AppleTranscriptPageTurn.Use and `content` the digest of the request.
+ (BOOL)validateModelReceipt:(NSDictionary *)receipt
                        page:(NSInteger)page
                         use:(NSInteger)use
                     content:(NSString *)content
              moduleRegistry:(id)registry
                  projection:(BOOL(NS_NOESCAPE ^)(NSArray<NSData *> *, NSString *))projection
    NS_SWIFT_NAME(validateModelReceipt(_:page:use:content:moduleRegistry:projection:));
@end

NS_ASSUME_NONNULL_END
