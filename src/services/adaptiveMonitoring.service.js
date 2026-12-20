const { ProbeCheck } = require("../models/probeCheck.model");
const { getIssueDefinition } = require("./issueDefinition.service");

const MIN_INTERVAL_MS = 10 * 1000; // 10 seconds
const MAX_BACKOFF_MS = 30 * 60 * 1000; // 30 minutes
const PERSISTENT_INFRA_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

const PERSISTENT_FAILURE_CODES = new Set([
    "PAYMENT_REQUIRED",
    "HOSTING_SUSPENDED",
    "ACCOUNT_SUSPENDED",
    "DOMAIN_EXPIRED",
    "DOMAIN_SUSPENDED",
    "SSL_EXPIRED"
]);

const parseRetryAfterMs = (retryAfterHeader, nowMs = Date.now()) => {
    if (!retryAfterHeader) return null;
    const raw = String(retryAfterHeader).trim();
    if (!raw) return null;

    if (/^\d+$/.test(raw)) {
        const seconds = Number.parseInt(raw, 10);
        return Math.min(MAX_BACKOFF_MS, Math.max(0, seconds * 1000));
    }

    const parsedDate = Date.parse(raw);
    if (!Number.isNaN(parsedDate)) {
        const delta = parsedDate - nowMs;
        return Math.min(MAX_BACKOFF_MS, Math.max(0, delta));
    }

    return null;
};

/**
 * Computes the next scheduled check interval, retryStrategy, and consecutive failure
 * count based on failure classification, HTTP Retry-After, and user auto-pause config.
 * Keeps the first failure at baseIntervalMs so the 15-minute repeat-issue detector
 * can confirm persistent problems before applying long backoff.
 */
const computeAdaptiveSchedule = ({
    monitor,
    isUp,
    classification = null,
    probeResult = null,
    now = new Date()
}) => {
    const baseIntervalMs = Math.max(MIN_INTERVAL_MS, (monitor.interval || 60) * 1000);

    if (isUp) {
        return {
            nextStatus: "UP",
            isActive: monitor.isActive ?? true,
            consecutiveFailures: 0,
            retryStrategy: "NORMAL",
            nextIntervalMs: baseIntervalMs,
            nextCheckAt: new Date(now.getTime() + baseIntervalMs),
            shouldAutoPause: false,
            failureFields: {
                currentFailureCode: null,
                currentFailureCategory: null,
                currentFailureMessage: null,
                currentFailureSeverity: null,
                currentFailureConfidence: null
            }
        };
    }

    const categoryChanged = Boolean(
        monitor.currentFailureCategory &&
            classification?.category &&
            monitor.currentFailureCategory !== classification.category
    );

    const nextConsecutiveFailures = categoryChanged
        ? 1
        : (monitor.consecutiveFailures || 0) + 1;

    const autoPauseEnabled = monitor.autoPauseEnabled !== false;
    const threshold = monitor.autoPauseThreshold || 6;

    const failureFields = {
        currentFailureCode: classification?.code || null,
        currentFailureCategory: classification?.category || null,
        currentFailureMessage: classification?.message || null,
        currentFailureSeverity: classification?.severity || null,
        currentFailureConfidence: classification?.confidence || null
    };

    if (autoPauseEnabled && nextConsecutiveFailures >= threshold) {
        return {
            nextStatus: "NEEDS_ATTENTION",
            isActive: false,
            consecutiveFailures: nextConsecutiveFailures,
            retryStrategy: "MANUAL",
            nextIntervalMs: null,
            nextCheckAt: null,
            shouldAutoPause: true,
            failureFields
        };
    }

    let nextIntervalMs;
    let retryStrategy = "BACKOFF";

    if (classification?.code === "RATE_LIMITED" && probeResult?.headers?.retryAfter) {
        const retryAfterMs = parseRetryAfterMs(probeResult.headers.retryAfter, now.getTime());
        nextIntervalMs = Math.min(
            MAX_BACKOFF_MS,
            Math.max(baseIntervalMs, retryAfterMs ?? baseIntervalMs)
        );
    } else if (
        PERSISTENT_FAILURE_CODES.has(classification?.code) &&
        classification?.confidence === "HIGH" &&
        nextConsecutiveFailures > 1
    ) {
        nextIntervalMs = Math.min(
            MAX_BACKOFF_MS,
            Math.max(baseIntervalMs, PERSISTENT_INFRA_INTERVAL_MS)
        );
    } else if (nextConsecutiveFailures === 1) {
        nextIntervalMs = baseIntervalMs;
        retryStrategy = "NORMAL";
    } else {
        const exponent = Math.min(10, nextConsecutiveFailures - 1);
        nextIntervalMs = Math.min(MAX_BACKOFF_MS, baseIntervalMs * Math.pow(2, exponent));
    }

    return {
        nextStatus: "DOWN",
        isActive: monitor.isActive ?? true,
        consecutiveFailures: nextConsecutiveFailures,
        retryStrategy,
        nextIntervalMs,
        nextCheckAt: new Date(now.getTime() + nextIntervalMs),
        shouldAutoPause: false,
        failureFields
    };
};

/**
 * Checks whether a monitor should be stopped because the same failureCode is
 * repeating continuously (either >= minRepeatCount consecutive identical errors
 * regardless of backoff interval, or >= minRepeatCount within the 15-minute window).
 */
const checkRepeatedIssueInWindow = async ({
    monitor,
    classification,
    now = new Date(),
    session = null
}) => {
    if (!monitor || !classification?.code || monitor.autoPauseEnabled === false) {
        return { shouldStop: false, repeatCount: 0, windowMinutes: 15 };
    }

    const issueDef = await getIssueDefinition(classification.code);
    if (issueDef && issueDef.autoStopEnabled === false) {
        return { shouldStop: false, repeatCount: 0, windowMinutes: 15 };
    }

    const windowMinutes = issueDef?.autoStopWindowMinutes || 15;
    const minRepeatCount = issueDef?.minRepeatCountInWindow || 3;

    // 1. Consecutive identical failureCode check (works even across long backoff intervals)
    const isSameAsPrevious = monitor.currentFailureCode === classification.code;
    const consecutiveSameCount = isSameAsPrevious ? (monitor.consecutiveFailures || 0) + 1 : 1;
    if (consecutiveSameCount >= minRepeatCount) {
        return {
            shouldStop: true,
            repeatCount: consecutiveSameCount,
            windowMinutes,
            minRepeatCount
        };
    }

    // 2. Sliding 15-minute window check on ProbeChecks
    const windowStart = new Date(now.getTime() - windowMinutes * 60 * 1000);
    const query = ProbeCheck.countDocuments({
        monitorId: monitor._id,
        failureCode: classification.code,
        checkedAt: { $gte: windowStart, $lte: now }
    });

    if (session) {
        query.session(session);
    }

    const existingCount = await query;
    const totalInWindow = existingCount + 1;

    return {
        shouldStop: totalInWindow >= minRepeatCount,
        repeatCount: totalInWindow,
        windowMinutes,
        minRepeatCount
    };
};

module.exports = {
    MIN_INTERVAL_MS,
    MAX_BACKOFF_MS,
    PERSISTENT_INFRA_INTERVAL_MS,
    parseRetryAfterMs,
    computeAdaptiveSchedule,
    checkRepeatedIssueInWindow
};

