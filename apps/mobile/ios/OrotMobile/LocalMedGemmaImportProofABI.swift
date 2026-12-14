import Foundation

@_cdecl("OrotLocalMedGemmaImportProofScopeIsCurrent")
func orotImportProofScopeIsCurrent(_ context: UnsafeMutableRawPointer?) -> Bool {
    guard let context else { return false }
    return Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .runtimeScopeIsCurrent
}

@_cdecl("OrotLocalMedGemmaImportProofHasDescriptor")
func orotImportProofHasDescriptor(_ context: UnsafeMutableRawPointer?) -> Bool {
    guard let context else { return false }
    return Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .hasCurrentImportDescriptor
}

@_cdecl("OrotLocalMedGemmaImportProofTakeFD")
func orotImportProofTakeFD(
    _ context: UnsafeMutableRawPointer?, _ turn: UnsafeMutableRawPointer?,
    _ shouldContinue: (@convention(c) (UnsafeMutableRawPointer?) -> Bool)?,
) -> Int32 {
    guard let context, let turn, let shouldContinue else { return -1 }
    return Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .takeProvedReadOnlyFD(turnCurrent: { shouldContinue(turn) })
}

@_cdecl("OrotLocalMedGemmaImportProofRelease")
func orotImportProofRelease(_ context: UnsafeMutableRawPointer?) {
    guard let context else { return }
    Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).release()
}

@_cdecl("OrotLocalMedGemmaImportProofCopyDigest")
func orotImportProofCopyDigest(
    _ context: UnsafeMutableRawPointer?, _ target: UnsafeMutablePointer<UInt8>?,
) -> Bool {
    guard let context, let target else { return false }
    return Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .copyLocalDigest(to: target)
}

@_cdecl("OrotLocalMedGemmaImportProofClaimPublication")
func orotImportProofClaimPublication(_ context: UnsafeMutableRawPointer?) -> Bool {
    guard let context else { return false }
    return Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .claimImportPublication()
}

@_cdecl("OrotLocalMedGemmaImportProofRetire")
func orotImportProofRetire(_ context: UnsafeMutableRawPointer?) {
    guard let context else { return }
    Unmanaged<LocalMedGemmaReceivedInventory.HeldExplicitRead>.fromOpaque(context).takeUnretainedValue()
        .retireImport()
}
