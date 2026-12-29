/// The end of every wait that has no end of its own.
enum OrotTestWaitLimit {
    /// Chosen from hosted logs between 2026-11-10 and 2026-12-25. In 604 passed UI cases with 24,357 polls, the slowest
    /// poll ran 145 seconds before its last look, on a slow host. In 266 jobs with an endless poll, a wait of this
    /// length would have ended before the job limit, so the job can still keep the evidence and its results.
    static let standard = Duration.seconds(180)
}
