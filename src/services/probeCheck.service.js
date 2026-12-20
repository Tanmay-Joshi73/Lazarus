const mongoose = require("mongoose");
const { ProbeCheck } = require("../models/probeCheck.model");
const { Monitor } = require("../models/monitor.model");
const { AppError } = require("../utils/errors");

/**
 * Evaluates whether a probe succeeded strictly against the monitor's
 * configured expectedStatusCodes (never treating unexpected 2xx/3xx/4xx/5xx as UP).
 */
const evaluateProbeStatus = (probeResult, expectedStatusCodes = [200]) => {
    if (probeResult.status === null || probeResult.status === undefined) {
        return false;
    }
    return expectedStatusCodes.includes(probeResult.status);
};

const formatProbeCheckDoc = (
    monitor,
    probeResult,
    checkedAt = new Date(),
    classification = null
) => {
    const isUp = evaluateProbeStatus(probeResult, monitor.expectedStatusCodes);
    const httpStatusCode = probeResult.status ?? null;

    let errorType = null;
    let errorMessage = null;

    if (!isUp) {
        if (httpStatusCode !== null) {
            errorType = "wrong_status";
            const statusText = probeResult.statusText ? ` (${probeResult.statusText})` : "";
            errorMessage =
                probeResult.error ||
                classification?.message ||
                `Unexpected HTTP status ${httpStatusCode}${statusText}`;
        } else {
            errorType = probeResult.outcome || "connection_error";
            errorMessage = probeResult.error || classification?.message || "Probe failed";
        }
    }

    return {
        monitorId: monitor._id,
        status: isUp ? "UP" : "DOWN",
        responseTime: probeResult.responseTime ?? null,
        httpStatusCode,
        errorType,
        errorMessage,
        failureCategory: isUp ? null : classification?.category || null,
        failureCode: isUp ? null : classification?.code || null,
        failureMessage: isUp ? null : classification?.message || null,
        severity: isUp ? null : classification?.severity || null,
        confidence: isUp ? null : classification?.confidence || null,
        retryRecommended: isUp ? true : classification?.retryRecommended ?? true,
        checkedAt
    };
};

/**
 * Appends a new immutable ProbeCheck record for every probe execution.
 */
const saveProbeCheck = async (
    monitor,
    probeResult,
    checkedAt = new Date(),
    session = null,
    classification = null
) => {
    const doc = formatProbeCheckDoc(monitor, probeResult, checkedAt, classification);
    const options = session ? { session } : undefined;
    const [saved] = await ProbeCheck.create([doc], options);
    return saved;
};

const parseDateParam = (value, paramName) => {
    if (value === undefined || value === null || value === "") {
        return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new AppError(`Invalid '${paramName}' date parameter`, 400, "INVALID_DATE_RANGE");
    }
    return date;
};

const getMonitorProbeChecks = async ({
    userId,
    monitorId,
    page = 1,
    limit = 20,
    from,
    to
}) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const fromDate = parseDateParam(from, "from");
    const toDate = parseDateParam(to, "to");

    if (fromDate && toDate && fromDate > toDate) {
        throw new AppError(
            "'from' date must be earlier than or equal to 'to' date",
            400,
            "INVALID_DATE_RANGE"
        );
    }

    const filter = { monitorId: monitor._id };
    if (fromDate || toDate) {
        filter.checkedAt = {};
        if (fromDate) filter.checkedAt.$gte = fromDate;
        if (toDate) filter.checkedAt.$lte = toDate;
    }

    const skip = (page - 1) * limit;

    const [checks, total] = await Promise.all([
        ProbeCheck.find(filter)
            .sort({ checkedAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        ProbeCheck.countDocuments(filter)
    ]);

    return {
        monitor: {
            id: monitor._id,
            name: monitor.name,
            url: monitor.url
        },
        probeChecks: checks.map((check) => ({
            id: check._id,
            monitorId: check.monitorId,
            status: check.status,
            responseTime: check.responseTime,
            httpStatusCode: check.httpStatusCode,
            errorType: check.errorType,
            errorMessage: check.errorMessage,
            failureCategory: check.failureCategory || null,
            failureCode: check.failureCode || null,
            failureMessage: check.failureMessage || null,
            severity: check.severity || null,
            confidence: check.confidence || null,
            retryRecommended: check.retryRecommended ?? true,
            checkedAt: check.checkedAt
        })),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
};

const getLatestMonitorProbeCheck = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const latest = await ProbeCheck.findOne({ monitorId: monitor._id })
        .sort({ checkedAt: -1 })
        .lean();

    return {
        monitor: {
            id: monitor._id,
            name: monitor.name,
            url: monitor.url
        },
        probeCheck: latest
            ? {
                  id: latest._id,
                  monitorId: latest.monitorId,
                  status: latest.status,
                  responseTime: latest.responseTime,
                  httpStatusCode: latest.httpStatusCode,
                  errorType: latest.errorType,
                  errorMessage: latest.errorMessage,
                  checkedAt: latest.checkedAt
              }
            : null
    };
};

module.exports = {
    evaluateProbeStatus,
    formatProbeCheckDoc,
    saveProbeCheck,
    getMonitorProbeChecks,
    getLatestMonitorProbeCheck
};

