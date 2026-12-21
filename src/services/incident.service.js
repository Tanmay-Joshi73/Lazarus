const mongoose = require("mongoose");
const { Incident } = require("../models/incident.model");
const { Monitor } = require("../models/monitor.model");
const { IncidentDiagnostic } = require("../models/incidentDiagnostic.model");
const { analyzeAndSaveIncidentDiagnostic } = require("./diagnosticEngine.service");
const { AppError } = require("../utils/errors");

/**
 * Opens a new OPEN incident for a monitor.
 * Relies on the MongoDB partial unique index on { monitorId: 1 } (status: "OPEN")
 * so concurrent probes cannot create duplicate open incidents.
 */
const openIncidentForMonitor = async ({
    monitorId,
    cause,
    failureCategory = null,
    failureCode = null,
    httpStatusCode = null,
    startedAt = new Date(),
    session = null
}) => {
    try {
        const options = session ? { session } : undefined;
        const [incident] = await Incident.create(
            [
                {
                    monitorId,
                    status: "OPEN",
                    cause,
                    failureCategory,
                    failureCode,
                    httpStatusCode,
                    startedAt,
                    resolvedAt: null,
                    duration: null
                }
            ],
            options
        );
        return incident;
    } catch (error) {
        // Partial unique index prevents duplicate OPEN incidents under concurrency.
        if (error.code === 11000) {
            return Incident.findOne({ monitorId, status: "OPEN" }, null, session ? { session } : undefined);
        }
        throw error;
    }
};

/**
 * Resolves the currently OPEN incident for a monitor and records
 * total downtime duration in milliseconds.
 */
const resolveOpenIncidentForMonitor = async ({
    monitorId,
    resolvedAt = new Date(),
    session = null
}) => {
    const options = session ? { session } : undefined;
    const openIncident = await Incident.findOne(
        { monitorId, status: "OPEN" },
        null,
        options
    );

    if (!openIncident) {
        return null;
    }

    const duration = Math.max(0, resolvedAt.getTime() - openIncident.startedAt.getTime());

    return Incident.findOneAndUpdate(
        { _id: openIncident._id, status: "OPEN" },
        {
            $set: {
                status: "RESOLVED",
                resolvedAt,
                duration
            }
        },
        { returnDocument: "after", ...(session ? { session } : {}) }
    );
};

const getMonitorIncidents = async ({ userId, monitorId, page = 1, limit = 20 }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const skip = (page - 1) * limit;

    const [incidents, total] = await Promise.all([
        Incident.find({ monitorId: monitor._id })
            .sort({ startedAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Incident.countDocuments({ monitorId: monitor._id })
    ]);

    return {
        monitor: {
            id: monitor._id,
            name: monitor.name,
            url: monitor.url
        },
        incidents: incidents.map((inc) => ({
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
            total,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
};

const getUserIncidents = async ({ userId, status, page = 1, limit = 20 }) => {
    const skip = (page - 1) * limit;

    const matchStage = {};
    if (status && ["OPEN", "RESOLVED"].includes(status.toUpperCase())) {
        matchStage.status = status.toUpperCase();
    }

    const userObjectId = new mongoose.Types.ObjectId(userId);

    const pipeline = [
        {
            $lookup: {
                from: "monitors",
                localField: "monitorId",
                foreignField: "_id",
                as: "monitor"
            }
        },
        { $unwind: "$monitor" },
        {
            $match: {
                "monitor.userId": userObjectId,
                ...matchStage
            }
        },
        { $sort: { startedAt: -1 } },
        {
            $facet: {
                items: [
                    { $skip: skip },
                    { $limit: limit },
                    {
                        $project: {
                            _id: 0,
                            id: "$_id",
                            monitorId: "$monitor._id",
                            monitorName: "$monitor.name",
                            monitorUrl: "$monitor.url",
                            status: 1,
                            cause: 1,
                            startedAt: 1,
                            resolvedAt: 1,
                            duration: 1,
                            createdAt: 1,
                            updatedAt: 1
                        }
                    }
                ],
                totalCount: [{ $count: "count" }]
            }
        }
    ];

    const [result] = await Incident.aggregate(pipeline);
    const incidents = result?.items || [];
    const total = result?.totalCount?.[0]?.count || 0;

    return {
        incidents,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
};

const getIncidentById = async ({ userId, incidentId }) => {
    if (!mongoose.Types.ObjectId.isValid(incidentId)) {
        throw new AppError("Invalid incident ID", 400, "INVALID_INCIDENT_ID");
    }

    const incident = await Incident.findById(incidentId).lean();
    if (!incident) {
        throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    const monitor = await Monitor.findOne({
        _id: incident.monitorId,
        userId
    }).lean();

    if (!monitor) {
        throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    return {
        id: incident._id,
        monitorId: monitor._id,
        monitorName: monitor.name,
        monitorUrl: monitor.url,
        status: incident.status,
        cause: incident.cause,
        startedAt: incident.startedAt,
        resolvedAt: incident.resolvedAt,
        duration: incident.duration,
        createdAt: incident.createdAt,
        updatedAt: incident.updatedAt
    };
};

const parseOptionalDate = (value, paramName) => {
    if (value === undefined || value === null || value === "") {
        return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new AppError(`Invalid '${paramName}' date parameter`, 400, "INVALID_DATE_RANGE");
    }
    return date;
};

const getMonitorIncidentSummary = async ({ userId, monitorId, from, to }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const fromDate = parseOptionalDate(from, "from");
    const toDate = parseOptionalDate(to, "to");
    if (fromDate && toDate && fromDate > toDate) {
        throw new AppError(
            "'from' date must be earlier than or equal to 'to' date",
            400,
            "INVALID_DATE_RANGE"
        );
    }

    const matchFilter = { monitorId: monitor._id };
    if (fromDate || toDate) {
        matchFilter.startedAt = {};
        if (fromDate) matchFilter.startedAt.$gte = fromDate;
        if (toDate) matchFilter.startedAt.$lte = toDate;
    }

    const [summary] = await Incident.aggregate([
        { $match: matchFilter },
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
                totalDowntimeMs: {
                    $sum: { $ifNull: ["$duration", 0] }
                },
                averageDurationMs: {
                    $avg: "$duration"
                }
            }
        }
    ]);

    return {
        monitor: {
            id: monitor._id,
            name: monitor.name,
            url: monitor.url
        },
        totalIncidents: summary?.totalIncidents || 0,
        openIncidents: summary?.openIncidents || 0,
        resolvedIncidents: summary?.resolvedIncidents || 0,
        totalDowntimeMs: summary?.totalDowntimeMs || 0,
        averageDurationMs:
            summary?.averageDurationMs !== null && summary?.averageDurationMs !== undefined
                ? Math.round(summary.averageDurationMs)
                : 0
    };
};

const getIncidentDiagnostic = async ({ userId, incidentId }) => {
    if (!mongoose.Types.ObjectId.isValid(incidentId)) {
        throw new AppError("Invalid incident ID", 400, "INVALID_INCIDENT_ID");
    }

    const incident = await Incident.findById(incidentId).lean();
    if (!incident) {
        throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    const monitor = await Monitor.findOne({
        _id: incident.monitorId,
        userId
    }).lean();

    if (!monitor) {
        throw new AppError("Incident not found", 404, "INCIDENT_NOT_FOUND");
    }

    let diagnostic = await IncidentDiagnostic.findOne({ incidentId: incident._id }).lean();
    if (!diagnostic) {
        diagnostic = await analyzeAndSaveIncidentDiagnostic({ monitor, incident });
    }

    return diagnostic;
};

module.exports = {
    openIncidentForMonitor,
    resolveOpenIncidentForMonitor,
    getMonitorIncidents,
    getUserIncidents,
    getIncidentById,
    getIncidentDiagnostic,
    getMonitorIncidentSummary
};
