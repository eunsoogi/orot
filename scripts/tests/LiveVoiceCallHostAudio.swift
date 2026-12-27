import Foundation

/// Audio without a microphone or a speaker. It keeps the capture callback so a test can speak,
/// and counts what the call asks of it.
final class HostVoiceAudio: RealtimeAudioPort {
    var isDrained = true
    var drained: (() -> Void)?
    var input: ((Data) -> Void)?
    private(set) var isRunning = false
    private(set) var starts = 0
    private(set) var played: [Data] = []
    private(set) var cancels = 0
    private(set) var inputMutes: [Bool] = []

    /// Every time a call configures or activates the audio session.
    private(set) var sessionStarts = 0
    private(set) lazy var ownership = AudioSessionOwnership(
        configure: { [unowned self] _, _, _ in sessionStarts += 1 },
        setActive: { [unowned self] in sessionStarts += $0 ? 1 : 0 },
    )

    func start(input: @escaping (Data) -> Void, failure _: @escaping () -> Void) throws {
        self.input = input
        isRunning = true
        starts += 1
    }

    func append(_ data: Data) throws {
        played.append(data)
    }

    func cancel() -> Int {
        cancels += 1
        return 0
    }

    func stop() {
        isRunning = false
    }

    func setInputMuted(_ muted: Bool) {
        inputMutes.append(muted)
    }

    /// One captured frame whose bytes name it, handed over as the audio thread does.
    func capture(_ mark: UInt8, onAudioThread: Bool = false) {
        guard onAudioThread else { input?(Data([mark, mark])); return }
        let done = DispatchSemaphore(value: 0)
        Thread.detachNewThread { [input] in
            input?(Data([mark, mark]))
            done.signal()
        }
        done.wait()
    }
}
