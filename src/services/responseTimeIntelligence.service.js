const FALLBACK_SLOW_THRESHOLD_MS = 1500;
const MIN_DEGRADED_RECENT_MS = 300;
const BASELINE_INCREASE_PERCENT = 150; // 2.5x baseline

const computePercentile = (sortedAsc, p) => {
    if (!sortedAsc.length) return null;
    const index = Math.ceil((p / 100) * sortedAsc.length) - 1;
    const clamped = Math.max(0, Math.min(sortedAsc.length - 1, index));
    return Math.round(sortedAsc[clamped]);
};

const computeMedian = (sortedAsc) => {
    if (!sortedAsc.length) return null;
    const mid = Math.floor(sortedAsc.length / 2);
    if (sortedAsc.length % 2 === 0) {
        return Math.round((sortedAsc[mid - 1] + sortedAsc[mid]) / 2);
    }
    return Math.round(sortedAsc[mid]);
};

const isMonotonicIncreasing = (values) => {
    if (values.length < 3) return false;
    for (let i = 1; i < values.length; i++) {
        if (values[i] <= values[i - 1]) {
            return false;
        }
    }
    return true;
};

/**
 * Analyze chronological ProbeChecks (oldest -> newest) for response-time trends and degradation.
 */
const analyzeResponseTimes = (chronologicalChecks = []) => {
    const validTimes = chronologicalChecks
        .map((c) => c.responseTime)
        .filter((rt) => typeof rt === "number" && Number.isFinite(rt) && rt >= 0);

    if (validTimes.length === 0) {
        return {
            sampleCount: 0,
            average: null,
            median: null,
            p95: null,
            p99: null,
            baselineAverage: null,
            recentAverage: null,
            percentageIncrease: null,
            consecutiveSlowCount: 0,
            isProgressivelyDegrading: false,
            hasSuddenSpike: false,
            degraded: false,
            reason: null
        };
    }

    const sorted = [...validTimes].sort((a, b) => a - b);
    const sum = validTimes.reduce((acc, v) => acc + v, 0);
    const average = Math.round(sum / validTimes.length);
    const median = computeMedian(sorted);
    const p95 = computePercentile(sorted, 95);
    const p99 = validTimes.length >= 10 ? computePercentile(sorted, 99) : null;

    const recentWindowSize = Math.min(4, Math.max(1, Math.floor(validTimes.length / 2)));
    const recentSlice = validTimes.slice(-recentWindowSize);
    const baselineSlice = validTimes.slice(0, validTimes.length - recentWindowSize);

    const recentAverage = Math.round(
        recentSlice.reduce((acc, v) => acc + v, 0) / recentSlice.length
    );

    const baselineAverage =
        baselineSlice.length >= 3
            ? Math.round(baselineSlice.reduce((acc, v) => acc + v, 0) / baselineSlice.length)
            : null;

    const percentageIncrease =
        baselineAverage && baselineAverage > 0
            ? Math.round(((recentAverage - baselineAverage) / baselineAverage) * 100)
            : null;

    const slowThreshold = baselineAverage
        ? Math.max(MIN_DEGRADED_RECENT_MS, baselineAverage * 2)
        : FALLBACK_SLOW_THRESHOLD_MS;

    let consecutiveSlowCount = 0;
    for (let i = validTimes.length - 1; i >= 0; i--) {
        if (validTimes[i] >= slowThreshold) {
            consecutiveSlowCount++;
        } else {
            break;
        }
    }

    const lastThreeOrFour = validTimes.slice(-Math.min(4, validTimes.length));
    const isProgressivelyDegrading =
        isMonotonicIncreasing(lastThreeOrFour) &&
        lastThreeOrFour[lastThreeOrFour.length - 1] >= MIN_DEGRADED_RECENT_MS &&
        (baselineAverage === null || recentAverage > baselineAverage * 1.5);

    const latest = validTimes[validTimes.length - 1];
    const hasSuddenSpike =
        baselineAverage !== null &&
        latest >= Math.max(MIN_DEGRADED_RECENT_MS, baselineAverage * 3);

    let degraded = false;
    let reason = null;

    if (
        baselineAverage !== null &&
        percentageIncrease !== null &&
        percentageIncrease >= BASELINE_INCREASE_PERCENT &&
        recentAverage >= MIN_DEGRADED_RECENT_MS
    ) {
        degraded = true;
        reason = `Recent response time (${recentAverage}ms) increased by ${percentageIncrease}% compared to historical baseline (${baselineAverage}ms).`;
    } else if (isProgressivelyDegrading) {
        degraded = true;
        reason = `Response times have been continuously increasing (${lastThreeOrFour.join("ms → ")}ms).`;
    } else if (baselineAverage === null && consecutiveSlowCount >= 2) {
        degraded = true;
        reason = `${consecutiveSlowCount} consecutive slow responses (>= ${FALLBACK_SLOW_THRESHOLD_MS}ms) detected.`;
    }

    return {
        sampleCount: validTimes.length,
        average,
        median,
        p95,
        p99,
        baselineAverage,
        recentAverage,
        percentageIncrease,
        consecutiveSlowCount,
        isProgressivelyDegrading,
        hasSuddenSpike,
        degraded,
        reason
    };
};

module.exports = {
    analyzeResponseTimes,
    FALLBACK_SLOW_THRESHOLD_MS,
    MIN_DEGRADED_RECENT_MS
};
