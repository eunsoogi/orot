#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (HttpEventStreamModule, RCTEventEmitter)
RCT_EXTERN_METHOD(start : (NSString *)requestId url : (NSString *)url headers : (NSDictionary *)
                      headers body : (NSString *)body watchedAnswer : (BOOL)watchedAnswer)
RCT_EXTERN_METHOD(cancel : (NSString *)requestId)
@end
