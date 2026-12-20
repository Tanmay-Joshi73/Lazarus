const mongoose = require("mongoose");
const { Monitor } = require("../models/monitor.model");
const { ProbeCheck } = require("../models/probeCheck.model");
const { Incident } = require("../models/incident.model");
const { AppError } = require("../utils/errors");

const RANGE_CONFIG = {
    "1h": { durationMs: 60 * 60 * 1000, bucketMs: 60 * 1000 },
    "6h": { durationMs: 6 * 60 * 60 * 1000, bucketMs: 5 * 60 * 1000 },
    "24h": { durationMs: 24 * 60 * 60 * 1000, bucketMs: 15 * 60 * 1000 },
    "7d": { durationMs: 7 * 24 * 60 * 60 * 1000, bucketMs: 60 * 60 * 1000 },
    "30d": { durationMs: 30 * 24 * 60 * 60 * 1000, bucketMs: 6 * 60 * 60 * 1000 },
    "90d": { durationMs: 90 * 24 * 60 * 60 * 1000, bucketMs: 24 * 60 * 60 * 1000 }
};

const MAX_RANGE_MS = 365 * 24 * 60 * 60 * 1000;

const pickCustomBucketMs = (spanMs) => {
    if (spanMs <= 2 * 60 * 60 * 1000) return 60 * 1000; // <= 2h -> 1m
    if (spanMs <= 12 * 60 * 60 * 1000) return 5 * 60 * 1000; // <= 12h -> 5m
    if (spanMs <= 48 * 60 * 60 * 1000) return 15 * 60 * 1000; // <= 48h -> 15m
    if (spanMs <= 14 * 24 * 60 * 60 * 1000) return 60 * 60 * 1000; // <= 14d -> 1h
    if (spanMs <= 45 * 24 * 60 * 60 * 1000) return 6 * 60 * 60 * 1000; // <= 45d -> 6h
    return 24 * 60 * 60 * 1000; // > 45d -> 1d
};

const parseTimeRange = ({ range, from, to } = {}) => {
    const now = new Date();

    if (from || to) {
        if (!from || !to) {
            throw new AppError(
                "Both 'from' and 'to' query parameters are required for custom ranges",
                400,
                "INVALID_DATE_RANGE"
            );
        }

        const fromDate = new Date(from);
        const toDate = new Date(to);

        if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
            throw new AppError("Invalid 'from' or 'to' ISO date", 400, "INVALID_DATE_RANGE");
        }

        if (fromDate >= toDate) {
            throw new AppError("'from' must be earlier than 'to'", 400, "INVALID_DATE_RANGE");
        }

        const spanMs = toDate.getTime() - fromDate.getTime();
        if (spanMs > MAX_RANGE_MS) {
            throw new AppError(
                "Requested date range cannot exceed 365 days",
                400,
                "DATE_RANGE_TOO_LARGE"
            );
        }

        return {
            rangeKey: "custom",
            fromDate,
            toDate,
            bucketMs: pickCustomBucketMs(spanMs)
        };
    }

    const rangeKey = range || "24h";
    const config = RANGE_CONFIG[rangeKey];
    if (!config) {
        throw new AppError(
            `Unsupported range '${rangeKey}'. Allowed: ${Object.keys(RANGE_CONFIG).join(", ")}`,
            400,
            "INVALID_RANGE"
        );
    }

    return {
        rangeKey,
        fromDate: new Date(now.getTime() - config.durationMs),
        toDate: now,
        bucketMs: config.bucketMs
    };
};

const verifyMonitorOwnership = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    return monitor;
};

const roundOrNull = (value) =>
    value !== null && value !== undefined && Number.isFinite(value)
        ? Math.round(value)
        : null;

/**
 * Aggregates ProbeCheck response times into chronological buckets using MongoDB
 * epoch-aligned bucketing and $percentile (MongoDB 7.0+).
 */
const getResponseTimeAnalytics = async ({ userId, monitorId, range, from, to }) => {
    const monitor = await verifyMonitorOwnership({ userId, monitorId });
    const { rangeKey, fromDate, toDate, bucketMs } = parseTimeRange({ range, from, to });

    const pipeline = [
        {
            $match: {
                monitorId: monitor._id,
                checkedAt: { $gte: fromDate, $lte: toDate }
            }
        },
        {
            $group: {
                _id: {
                    $toDate: {
                        $subtract: [
                            { $toLong: "$checkedAt" },
                            { $mod: [{ $toLong: "$checkedAt" }, bucketMs] }
                        ]
                    }
                },
                averageResponseTime: { $avg: "$responseTime" },
                minimumResponseTime: { $min: "$responseTime" },
                maximumResponseTime: { $max: "$responseTime" },
                p95Array: {
                    $percentile: {
                        input: "$responseTime",
                        p: [0.95],
                        method: "approximate"
                    }
                },
                totalChecks: { $sum: 1 },
                successfulChecks: {
                    $sum: { $cond: [{ $eq: ["$status", "UP"] }, 1, 0] }
                },
                failedChecks: {
                    $sum: { $cond: [{ $eq: ["$status", "DOWN"] }, 1, 0] }
                }
            }
        },
        { $sort: { _id: 1 } },
        { $limit: 500 },
        {
            $project: {
                _id: 0,
                timestamp: "$_id",
                averageResponseTime: 1,
                minimumResponseTime: 1,
                maximumResponseTime: 1,
                p95ResponseTime: { $arrayElemAt: ["$p95Array", 0] },
                totalChecks: 1,
                successfulChecks: 1,
                failedChecks: 1
            }
        }
    ];

    const rows = await ProbeCheck.aggregate(pipeline);

    const points = rows.map((row) => ({
        timestamp: new Date(row.timestamp).toISOString(),
        averageResponseTime: roundOrNull(row.averageResponseTime),
        minimumResponseTime: roundOrNull(row.minimumResponseTime),
        maximumResponseTime: roundOrNull(row.maximumResponseTime),
        p95ResponseTime: roundOrNull(row.p95ResponseTime),
        totalChecks: row.totalChecks,
        successfulChecks: row.successfulChecks,
        failedChecks: row.failedChecks
    }));

    return {
        range: rangeKey,
        bucketMs,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        points
    };
};

/**
 * Computes overall latency percentiles and measured-check uptime percentage
 * (successfulChecks / totalChecks * 100) plus incident downtime totals.
 */
const getSummaryAnalytics = async ({ userId, monitorId, range, from, to }) => {
    const monitor = await verifyMonitorOwnership({ userId, monitorId });
    const { rangeKey, fromDate, toDate } = parseTimeRange({ range, from, to });

    const [probeStats] = await ProbeCheck.aggregate([
        {
            $match: {
                monitorId: monitor._id,
                checkedAt: { $gte: fromDate, $lte: toDate }
            }
        },
        {
            $group: {
                _id: null,
                averageResponseTime: { $avg: "$responseTime" },
                minimumResponseTime: { $min: "$responseTime" },
                maximumResponseTime: { $max: "$responseTime" },
                percentiles: {
                    $percentile: {
                        input: "$responseTime",
                        p: [0.95, 0.99],
                        method: "approximate"
                    }
                },
                totalChecks: { $sum: 1 },
                successfulChecks: {
                    $sum: { $cond: [{ $eq: ["$status", "UP"] }, 1, 0] }
                },
                failedChecks: {
                    $sum: { $cond: [{ $eq: ["$status", "DOWN"] }, 1, 0] }
                }
            }
        }
    ]);

    const [incidentStats] = await Incident.aggregate([
        {
            $match: {
                monitorId: monitor._id,
                startedAt: { $gte: fromDate, $lte: toDate }
            }
        },
        {
            $group: {
                _id: null,
                totalDowntime: { $sum: { $ifNull: ["$duration", 0] } },
                averageDowntime: { $avg: "$duration" }
            }
        }
    ]);

    const totalChecks = probeStats?.totalChecks || 0;
    const successfulChecks = probeStats?.successfulChecks || 0;
    const failedChecks = probeStats?.failedChecks || 0;

    return {
        range: rangeKey,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        uptimeCalculationMethod: "measured_checks",
        averageResponseTime: roundOrNull(probeStats?.averageResponseTime),
        minimumResponseTime: roundOrNull(probeStats?.minimumResponseTime),
        maximumResponseTime: roundOrNull(probeStats?.maximumResponseTime),
        p95ResponseTime: roundOrNull(probeStats?.percentiles?.[0]),
        p99ResponseTime: roundOrNull(probeStats?.percentiles?.[1]),
        totalChecks,
        successfulChecks,
        failedChecks,
        uptimePercentage:
            totalChecks > 0
                ? Number(((successfulChecks / totalChecks) * 100).toFixed(2))
                : null,
        totalDowntime: incidentStats?.totalDowntime || 0,
        averageDowntime: roundOrNull(incidentStats?.averageDowntime) ?? 0
    };
};

const LATENCY_BUCKETS = [
    { boundary: 0, label: "0-100ms" },
    { boundary: 100, label: "100-200ms" },
    { boundary: 200, label: "200-300ms" },
    { boundary: 300, label: "300-500ms" },
    { boundary: "500+", label: "500ms+" }
];

const getLatencyDistribution = async ({ userId, monitorId, range, from, to }) => {
    const monitor = await verifyMonitorOwnership({ userId, monitorId });
    const { rangeKey, fromDate, toDate } = parseTimeRange({ range, from, to });

    const buckets = await ProbeCheck.aggregate([
        {
            $match: {
                monitorId: monitor._id,
                checkedAt: { $gte: fromDate, $lte: toDate },
                responseTime: { $ne: null }
            }
        },
        {
            $bucket: {
                groupBy: "$responseTime",
                boundaries: [0, 100, 200, 300, 500],
                default: "500+",
                output: {
                    count: { $sum: 1 }
                }
            }
        }
    ]);

    const countByBoundary = new Map(buckets.map((b) => [b._id, b.count]));
    const totalMeasured = buckets.reduce((sum, b) => sum + b.count, 0);

    const distribution = LATENCY_BUCKETS.map((bucket) => {
        const count = countByBoundary.get(bucket.boundary) || 0;
        const percentage =
            totalMeasured > 0 ? Number(((count / totalMeasured) * 100).toFixed(1)) : 0;
        return {
            range: bucket.label,
            count,
            percentage
        };
    });

    return {
        range: rangeKey,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        totalMeasured,
        distribution
    };
};

const getAvailabilityTimeline = async ({
    userId,
    monitorId,
    range,
    from,
    to,
    limit = 100
}) => {
    const monitor = await verifyMonitorOwnership({ userId, monitorId });
    const { rangeKey, fromDate, toDate } = parseTimeRange({ range, from, to });
    const boundedLimit = Math.min(300, Math.max(1, Number(limit) || 100));

    const checks = await ProbeCheck.find({
        monitorId: monitor._id,
        checkedAt: { $gte: fromDate, $lte: toDate }
    })
        .sort({ checkedAt: -1 })
        .limit(boundedLimit)
        .lean();

    const chronological = checks.reverse();

    return {
        range: rangeKey,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        method: monitor.method,
        timeline: chronological.map((check) => ({
            id: check._id,
            timestamp: new Date(check.checkedAt).toISOString(),
            status: check.status,
            httpStatusCode: check.httpStatusCode,
            responseTime: check.responseTime,
            errorType: check.errorType,
            errorMessage: check.errorMessage,
            failureCategory: check.failureCategory || null,
            failureCode: check.failureCode || null,
            failureMessage: check.failureMessage || null,
            severity: check.severity || null,
            confidence: check.confidence || null
        }))
    };
};

const getIncidentAnalytics = async ({ userId, monitorId, range, from, to }) => {
    const monitor = await verifyMonitorOwnership({ userId, monitorId });
    const { rangeKey, fromDate, toDate } = parseTimeRange({ range, from, to });

    const [incidents, [aggStats]] = await Promise.all([
        Incident.find({
            monitorId: monitor._id,
            startedAt: { $gte: fromDate, $lte: toDate }
        })
            .sort({ startedAt: -1 })
            .limit(200)
            .lean(),
        Incident.aggregate([
            {
                $match: {
                    monitorId: monitor._id,
                    startedAt: { $gte: fromDate, $lte: toDate }
                }
            },
            {
                $group: {
                    _id: null,
                    totalIncidents: { $sum: 1 },
                    openIncidents: {
                        $sum: { $cond: [{ $eq: ["$status", "OPEN"] }, 1, 0] }
                    },
                    resolvedIncidents: {
                        $sum: { $cond: [{ $eq: ["$status", "RESOLVED"] }, 1, 0] }
                    },
                    totalDowntime: { $sum: { $ifNull: ["$duration", 0] } },
                    averageDowntime: { $avg: "$duration" },
                    longestIncident: { $max: "$duration" }
                }
            }
        ])
    ]);

    return {
        range: rangeKey,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        summary: {
            totalIncidents: aggStats?.totalIncidents || 0,
            openIncidents: aggStats?.openIncidents || 0,
            resolvedIncidents: aggStats?.resolvedIncidents || 0,
            totalDowntime: aggStats?.totalDowntime || 0,
            averageDowntime: roundOrNull(aggStats?.averageDowntime) ?? 0,
            longestIncident: roundOrNull(aggStats?.longestIncident) ?? 0
        },
        incidents: incidents.map((inc) => ({
            id: inc._id,
            monitorId: inc.monitorId,
            status: inc.status,
            cause: inc.cause,
            failureCategory: inc.failureCategory || null,
            failureCode: inc.failureCode || null,
            startedAt: inc.startedAt,
            resolvedAt: inc.resolvedAt,
            duration: inc.duration
        }))
    };
};

module.exports = {
    RANGE_CONFIG,
    parseTimeRange,
    getResponseTimeAnalytics,
    getSummaryAnalytics,
    getLatencyDistribution,
    getAvailabilityTimeline,
    getIncidentAnalytics
};

