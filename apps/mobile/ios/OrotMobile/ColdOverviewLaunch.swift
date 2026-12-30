import Darwin
import Foundation
import QuartzCore

/// Facts about this process that exist before any JavaScript runs.
enum ColdOverviewLaunch {
    /// The process start on the clock of `CACurrentMediaTime`. The system keeps it as a clock
    /// time, so the distance is taken once and only milliseconds since then are used.
    static let processStart: CFTimeInterval = {
        let now = CACurrentMediaTime()
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0, size > 0 else { return now }
        let started = info.kp_proc.p_starttime
        let seconds = Double(started.tv_sec) + Double(started.tv_usec) / 1_000_000
        return now - max(0, Date().timeIntervalSince1970 - seconds)
    }()

    static func milliseconds(_ time: CFTimeInterval = CACurrentMediaTime()) -> Double {
        (time - processStart) * 1000
    }

    /// iOS marks a process that it started ahead of a tap. Without that mark, a process that
    /// waited a second for its first window was started for work in the background.
    static func kind(environment: [String: String], appLaunchedMs: Double, sceneConnectedMs: Double) -> ColdOverviewStart.Launch {
        if environment["ActivePrewarm"] == "1" {
            return .prewarmed
        }
        return sceneConnectedMs - appLaunchedMs >= 1000 ? .background : .cold
    }

    /// Written by the build phase "Write build commit".
    static func commit(in bundle: Bundle = .main) -> String {
        guard let url = bundle.url(forResource: "BuildCommit", withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "unknown" }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// When this copy of the app was put on the iPhone and when the iPhone last started.
    static func origin(bundle: Bundle = .main) -> ColdOverviewHistory.Origin {
        // The status change time is set by the system and is not taken over from the archive.
        var status = stat()
        let installed = stat(bundle.bundlePath, &status) == 0
            ? Date(timeIntervalSince1970: Double(status.st_ctimespec.tv_sec)) : nil
        var boot = timeval()
        var size = MemoryLayout<timeval>.stride
        var name = [CTL_KERN, KERN_BOOTTIME]
        let restarted = sysctl(&name, 2, &boot, &size, nil, 0) == 0 && boot.tv_sec > 0
            ? Date(timeIntervalSince1970: Double(boot.tv_sec)) : nil
        return .init(installed: installed, restarted: restarted)
    }
}
