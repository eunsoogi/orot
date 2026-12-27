import AVFoundation
import Darwin
import Foundation

/// The local, routed tone shares the call's player, but not its network or caption queues.
enum RealtimeVoiceConnectingCue {
    /// Contrasting pitches make readiness recognizable without a long sound or
    /// a device gain change. The player and iOS still own the actual route/volume.
    private static let segments: [(milliseconds: Int, frequency: Double, level: Double)] = [
        (44, 784, 0.22),
        (7, 0, 0),
        (62, 1176, 0.24),
    ]

    static func buffer(format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let rate = format.sampleRate
        guard (8000.0 ... 96000.0).contains(rate), format.channelCount == 1 else { return nil }
        let lengths = segments.map { Int((rate * Double($0.milliseconds) / 1000).rounded()) }
        let count = AVAudioFrameCount(lengths.reduce(0, +))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count),
              let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = count
        var offset = 0
        for (segment, length) in zip(segments, lengths) {
            for index in 0 ..< length {
                let progress = Double(index) / Double(length - 1)
                let envelope = sin(.pi * progress)
                let phase = 2 * .pi * segment.frequency * Double(index) / rate
                samples[offset + index] = Float(segment.level * sin(phase) * envelope * envelope)
            }
            offset += length
        }
        return buffer
    }
}

/// Check the capture timestamp, not delivery time: a buffer from before the cue ended or the mute
/// was lifted can reach the tap late.
final class RealtimeVoiceCueCaptureFence: @unchecked Sendable {
    private let lock = NSLock()
    private var playedThrough: UInt64?

    func close() {
        lock.lock(); defer { lock.unlock() }
        playedThrough = nil
    }

    func open(after hostTime: UInt64) {
        lock.lock(); defer { lock.unlock() }
        playedThrough = hostTime
    }

    func permits(hostTime: UInt64?) -> Bool {
        guard let hostTime, lock.try() else { return false }
        defer { lock.unlock() }
        return playedThrough.map { hostTime > $0 } ?? false
    }
}

/// A dedicated echo-processed graph. Only explicitly consented Realtime calls use this sink.
protocol RealtimeAudioPort: AnyObject {
    var isDrained: Bool { get }
    var drained: (() -> Void)? { get set }
    func start(input: @escaping (Data) -> Void, failure: @escaping () -> Void) throws
    func append(_ data: Data) throws
    func cancel() -> Int
    func stop()
    /// Silence the microphone only. Output and the running engine stay as they are.
    func setInputMuted(_ muted: Bool)
    /// Whether the engine still runs, so that lifting a mute has nothing to start.
    var isRunning: Bool { get }
}

extension RealtimeAudioPort {
    var isRunning: Bool {
        true
    }
}

/// Production graph accepts the owned readiness transition; test and legacy ports retain immediate start.
protocol RealtimeVoiceReadyCueAudioPort: RealtimeAudioPort {
    func start(input: @escaping (Data) -> Void, failure: @escaping () -> Void,
               playReadyCue: Bool, ready: @escaping () -> Void) throws
}

extension RealtimeVoiceAudio {
    var isRunning: Bool {
        engine.isRunning
    }

    /// Mute the voice processing input, which keeps the engine and its output running. The fence also
    /// drops what the tap already holds, on both sides of the mute.
    func setInputMuted(_ muted: Bool) {
        if muted {
            captureFence.close()
        }
        engine.inputNode.isVoiceProcessingInputMuted = muted
        if !muted {
            captureFence.open(after: mach_absolute_time())
        }
    }
}

extension RealtimeVoiceCall {
    func finishAudioStart(input: @escaping (Data) -> Void, failure: @escaping () -> Void,
                          ready: @escaping () -> Void) throws
    {
        if let audio = audio as? RealtimeVoiceReadyCueAudioPort {
            try audio.start(input: input, failure: failure, playReadyCue: foreground(), ready: ready)
        } else {
            try audio.start(input: input, failure: failure)
            ready()
        }
    }
}
