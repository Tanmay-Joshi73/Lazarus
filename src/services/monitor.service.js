const mongoose = require("mongoose");
const { Monitor } = require("../models/monitor.model");
const { Incident } = require("../models/incident.model");
const probeService = require("../../service/monitor.service");
const { supportsTransactions } = require("../config/database");
const { AppError } = require("../utils/errors");
const {
    openIncidentForMonitor,
    resolveOpenIncidentForMonitor
} = require("./incident.service");

const formatProbeFailureCause = (probeResult) => {
    if (probeResult.status !== null && probeResult.status !== undefined) {
        const statusText = probeResult.statusText ? ` (${probeResult.statusText})` : "";
        return `Unexpected HTTP status ${probeResult.status}${statusText}`;
    }
    if (probeResult.error) {
        return `${probeResult.outcome || "probe_error"}: ${probeResult.error}`;
    }
    return probeResult.outcome || "Probe failed";
};

const evaluateProbeStatus = (probeResult, expectedStatusCodes) => {
    if (probeResult.status === null || probeResult.status === undefined) {
        return false;
    }
    return expectedStatusCodes.includes(probeResult.status);
};

const runWithOptionalTransaction = async (fn) => {
    if (!supportsTransactions()) {
        return fn(null);
    }

    const session = await mongoose.startSession();
    try {
        let result;
        await session.withTransaction(async () => {
            result = await fn(session);
        });
        return result;
    } finally {
        await session.endSession();
    }
};

const executeProbeForMonitor = async (monitor) => {
    const probeResult = await probeService.probeUrl(monitor.url);
    const checkedAt = new Date();
    const isUp = evaluateProbeStatus(probeResult, monitor.expectedStatusCodes);
    const nextStatus = isUp ? "UP" : "DOWN";
    const responseTime = probeResult.responseTime ?? null;

    const updatedMonitor = await runWithOptionalTransaction(async (session) => {
        const queryOptions = { returnDocument: "before", ...(session ? { session } : {}) };
        const previousMonitor = await Monitor.findByIdAndUpdate(
            monitor._id,
            {
                $set: {
                    currentStatus: nextStatus,
                    lastCheckedAt: checkedAt,
                    lastResponseTime: responseTime
                }
            },
            queryOptions
        );

        if (!previousMonitor) {
            return null;
        }

        if (nextStatus === "DOWN") {
            const cause = formatProbeFailureCause(probeResult);
            await openIncidentForMonitor({
                monitorId: monitor._id,
                cause,
                startedAt: checkedAt,
                session
            });
        } else if (nextStatus === "UP") {
            await resolveOpenIncidentForMonitor({
                monitorId: monitor._id,
                resolvedAt: checkedAt,
                session
            });
        }

        return Monitor.findById(monitor._id, null, session ? { session } : undefined);
    });

    return {
        monitor: updatedMonitor,
        probeResult
    };
};

const createMonitor = async ({ userId, data }) => {
    const monitor = await Monitor.create({
        userId,
        name: data.name,
        url: data.url,
        method: data.method,
        interval: data.interval,
        timeout: data.timeout,
        expectedStatusCodes: data.expectedStatusCodes,
        isActive: data.isActive,
        currentStatus: "PENDING",
        lastCheckedAt: null,
        lastResponseTime: null
    });

    const { monitor: updatedMonitor, probeResult } = await executeProbeForMonitor(monitor);

    return {
        monitor: updatedMonitor || monitor,
        initialProbe: probeResult
    };
};

const getUserMonitors = async ({ userId, page = 1, limit = 20 }) => {
    const skip = (page - 1) * limit;
    const filter = { userId };

    const [monitors, total] = await Promise.all([
        Monitor.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Monitor.countDocuments(filter)
    ]);

    const monitorIds = monitors.map((m) => m._id);

    let openCountsMap = new Map();
    if (monitorIds.length > 0) {
        const openCounts = await Incident.aggregate([
            {
                $match: {
                    monitorId: { $in: monitorIds },
                    status: "OPEN"
                }
            },
            {
                $group: {
                    _id: "$monitorId",
                    count: { $sum: 1 }
                }
            }
        ]);
        openCountsMap = new Map(openCounts.map((item) => [item._id.toString(), item.count]));
    }

    return {
        monitors: monitors.map((m) => ({
            id: m._id,
            name: m.name,
            url: m.url,
            method: m.method,
            currentStatus: m.currentStatus,
            interval: m.interval,
            timeout: m.timeout,
            expectedStatusCodes: m.expectedStatusCodes,
            isActive: m.isActive,
            lastCheckedAt: m.lastCheckedAt,
            lastResponseTime: m.lastResponseTime,
            openIncidentCount: openCountsMap.get(m._id.toString()) || 0,
            createdAt: m.createdAt,
            updatedAt: m.updatedAt
        })),
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
};

const getMonitorDetails = async ({ userId, monitorId, page = 1, limit = 20 }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const skip = (page - 1) * limit;

    const [history, totalIncidents, openIncidents, resolvedIncidents] = await Promise.all([
        Incident.find({ monitorId: monitor._id })
            .sort({ startedAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Incident.countDocuments({ monitorId: monitor._id }),
        Incident.countDocuments({ monitorId: monitor._id, status: "OPEN" }),
        Incident.countDocuments({ monitorId: monitor._id, status: "RESOLVED" })
    ]);

    return {
        id: monitor._id,
        name: monitor.name,
        url: monitor.url,
        method: monitor.method,
        currentStatus: monitor.currentStatus,
        interval: monitor.interval,
        timeout: monitor.timeout,
        expectedStatusCodes: monitor.expectedStatusCodes,
        isActive: monitor.isActive,
        lastCheckedAt: monitor.lastCheckedAt,
        lastResponseTime: monitor.lastResponseTime,
        createdAt: monitor.createdAt,
        updatedAt: monitor.updatedAt,
        incidents: {
            total: totalIncidents,
            open: openIncidents,
            resolved: resolvedIncidents,
            history: history.map((inc) => ({
                id: inc._id,
                monitorId: inc.monitorId,
                status: inc.status,
                cause: inc.cause,
                startedAt: inc.startedAt,
                resolvedAt: inc.resolvedAt,
                duration: inc.duration,
                createdAt: inc.createdAt,
                updatedAt: inc.updatedAt
            })),
            pagination: {
                page,
                limit,
                total: totalIncidents,
                totalPages: Math.ceil(totalIncidents / limit) || 1
            }
        }
    };
};

const updateMonitor = async ({ userId, monitorId, updates }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const allowedUpdates = {};
    const updatableFields = [
        "name",
        "url",
        "method",
        "interval",
        "timeout",
        "expectedStatusCodes",
        "isActive"
    ];

    for (const field of updatableFields) {
        if (updates[field] !== undefined) {
            allowedUpdates[field] = updates[field];
        }
    }

    const monitor = await Monitor.findOneAndUpdate(
        { _id: monitorId, userId },
        { $set: allowedUpdates },
        { returnDocument: "after", runValidators: true }
    );

    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    return monitor;
};

const deleteMonitor = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const deletedMonitor = await runWithOptionalTransaction(async (session) => {
        const monitor = await Monitor.findOneAndDelete(
            { _id: monitorId, userId },
            session ? { session } : undefined
        );

        if (!monitor) {
            return null;
        }

        await Incident.deleteMany(
            { monitorId: monitor._id },
            session ? { session } : undefined
        );

        return monitor;
    });

    if (!deletedMonitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    // Future scheduler hook: cancel/unschedule any recurring job for deletedMonitor._id here.
    return deletedMonitor;
};

module.exports = {
    createMonitor,
    getUserMonitors,
    getMonitorDetails,
    updateMonitor,
    deleteMonitor,
    executeProbeForMonitor,
    evaluateProbeStatus
};
