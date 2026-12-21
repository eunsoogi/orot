#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE (MedicalDocumentImportModule, NSObject)
RCT_EXTERN_METHOD(pickMedicalDocument : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(pickMedicalDocumentPhoto : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(pickConversationImage : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(loadMedicalDocumentOriginalPhoto : (NSString *)sourceID expectedContentHash : (
    NSString *_Nullable)expectedContentHash resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(discardMedicalDocument : (NSString *)sourceID resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(ensureMedicalDocumentOriginal : (NSString *)retainedSourceID stagedSourceID : (
    NSString *)stagedSourceID expectedContentHash : (NSString *)
                      expectedContentHash resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(reconcileMedicalDocumentFiles : (NSArray<NSString *> *)sourceIDs resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(stageMedicalDocumentDeletion : (NSString *)sourceID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(restoreMedicalDocumentDeletion : (NSString *)sourceID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(commitMedicalDocumentDeletion : (NSString *)sourceID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(stageMedicalDocumentIncarnationDeletion : (NSString *)
                      sourceID expectedContentHash : (NSString *)expectedContentHash resolver : (
                          RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(restoreMedicalDocumentIncarnationDeletion : (NSString *)receiptID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(commitMedicalDocumentIncarnationDeletion : (NSString *)receiptID resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
@end

@interface RCT_EXTERN_MODULE (ConversationStoredPhotoModule, NSObject)
RCT_EXTERN_METHOD(save : (NSString *)reply session : (NSString *)session version : (NSInteger)
                      version images : (NSArray *)images resolver : (RCTPromiseResolveBlock)
                          resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(read : (NSString *)reply session : (NSString *)session resolver : (
    RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(reconcile : (NSArray *)replies resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(discardConfirmedSource : (NSString *)source resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject)
@end
