import AVFoundation
import Foundation

/// Mac host cannot compile the shipping concrete audio engine's platform overlay.
/// The actual coordinator and actual port protocol are retained. Synthetic fixtures
/// inject both graph ports; a default graph touching this host-only seam is a test failure.
final class VoiceDuplexAudioEngine {
    init() {
        fatalError("Host must inject its audio port")
    }

    func start(input _: @escaping (AVAudioPCMBuffer) -> Void) throws {
        fatalError("Host default audio is unavailable")
    }

    func speak(_: String, language _: String, completion _: @escaping (Bool) -> Void) throws {
        fatalError("Host default audio is unavailable")
    }

    func cancelPlayback() {
        fatalError("Host default audio is unavailable")
    }

    func stop() {
        fatalError("Host default audio is unavailable")
    }
}

final class VoiceDuplexRecognition {
    init() {
        fatalError("Host must inject its recognition port")
    }

    func start(locale _: Locale, onSpeechStarted _: @escaping (Int) -> Void,
               onTranscript _: @escaping (Int, String) -> Void, onFailure _: @escaping (Error) -> Void) throws
    {
        fatalError("Host default recognition is unavailable")
    }

    func append(_: AVAudioPCMBuffer) {
        fatalError("Host default recognition is unavailable")
    }

    func finishTurn() {
        fatalError("Host default recognition is unavailable")
    }

    func stop() {
        fatalError("Host default recognition is unavailable")
    }
}
