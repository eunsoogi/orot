import ObjectiveC
import UIKit

/// The app and system around one synthetic call. Its system call activates at once, starts no
/// CallKit call, and lets a test use the system's own call screen.
final class HostVoiceApp: VoiceSystemCallPort {
    var state = UIApplication.State.active {
        didSet { Self.provideProtectedData }
    }

    /// The person's grant for the tool model, as the shipping witness reads it.
    var consented = true
    private var mute = VoiceSystemCallMute()
    private var muted: (() -> Void)?
    private(set) var end: (() -> Void)?
    private(set) var owner: UUID?

    /// Whether the system's own call screen shows the call as muted.
    var screenShowsMuted: Bool {
        mute.isMuted
    }

    /// Press the mute button of the system's call screen, answered by the shipping rule. Returns
    /// whether the system got what it asked for.
    @discardableResult
    func pressSystemMute(_ isMuted: Bool = true) -> Bool {
        switch mute.answer(UUID(), muted: isMuted) {
        case .done: return true
        case .refuse: return false
        case .mute: muted?(); return true
        }
    }

    func start(owner: UUID, prepare: @escaping () throws -> Void, activated: @escaping () -> Void,
               ended: @escaping () -> Void, muted: @escaping () -> Void) throws
    {
        self.owner = owner; self.muted = muted; end = ended
        mute = VoiceSystemCallMute()
        try prepare()
        activated()
    }

    func setMuted(_ isMuted: Bool, owner: UUID) {
        guard owner == self.owner, mute.isMuted != isMuted else { return }
        let action = UUID()
        mute.willRequest(action, muted: isMuted)
        _ = mute.answer(action, muted: isMuted)
    }

    func end(owner: UUID) {
        guard owner == self.owner else { return }
        self.owner = nil; muted = nil; end = nil
    }

    /// A host tool has no application object. Shipping code reads only this one property of it.
    private static let provideProtectedData: Void = {
        final class Application: NSObject {
            @objc let isProtectedDataAvailable = true
        }
        let application = Application()
        let shared: @convention(block) (AnyObject) -> AnyObject = { _ in application }
        let method = class_getClassMethod(UIApplication.self, NSSelectorFromString("sharedApplication"))!
        method_setImplementation(method, imp_implementationWithBlock(shared))
    }()
}
