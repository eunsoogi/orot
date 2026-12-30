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
    private var ended: ((VoiceSystemCallEnd) -> Void)?
    var end: (() -> Void)? {
        ended.map { callback in { callback(.failure) } }
    }

    var acceptedEnd: (() -> Void)? {
        ended.map { callback in { callback(.action) } }
    }

    private(set) var owner: UUID?
    /// How many system calls were started.
    private(set) var starts = 0

    /// Whether the system's own call screen shows the call as muted.
    var screenShowsMuted: Bool {
        mute.isMuted
    }

    /// What the system got for each press on the mute button of its call screen, in order.
    private(set) var answers: [Bool] = []

    /// Press that button, under the shipping rule. A release is answered once the service confirms it.
    func pressSystemMute(_ isMuted: Bool = true) {
        mute.perform(UUID(), muted: isMuted, mute: { muted?() }, answer: { self.answers.append($0) })
    }

    func onRelease(owner: UUID, _ release: @escaping () -> Bool) {
        if owner == self.owner {
            mute.release = release
        }
    }

    func start(owner: UUID, prepare: @escaping () throws -> Void, activated: @escaping () -> Void,
               ended: @escaping (VoiceSystemCallEnd) -> Void, muted: @escaping () -> Void) throws
    {
        starts += 1
        self.owner = owner; self.muted = muted; self.ended = ended
        mute = VoiceSystemCallMute()
        try prepare()
        activated()
    }

    func setMuted(_ isMuted: Bool, owner: UUID) {
        guard owner == self.owner, let action = mute.change(to: isMuted) else { return }
        mute.perform(action, muted: isMuted, mute: {}, answer: { _ in })
    }

    /// Emulate an accepted End action, not a real CallKit UI event.
    func pressSystemEnd() {
        acceptedEnd?()
    }

    func end(owner: UUID) {
        guard owner == self.owner else { return }
        self.owner = nil; muted = nil; ended = nil; mute.end()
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

extension HostVoiceCall {
    /// The arguments that keep these words of the user.
    static func change(_ words: String) -> String {
        #"{"action":"save","item":"memory","target":"","from":"\#(words)","text":"\#(words)"}"#
    }
}
