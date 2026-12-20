const mongoose = require("mongoose");
const { Incident } = require("../models/incident.model");
const { Monitor } = require("../models/monitor.model");
const { AppError } = require("../utils/errors");

const openIncidentForMonitor = async ({ monitorId, cause, startedAt = new Date(), session = null }) => {
    try {
        const options = session ? { session } : undefined;
        const [incident] = await Incident.create(
            [
                {
                    monitorId,
                    status: "OPEN",
                    cause,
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

module.exports = {
    openIncidentForMonitor,
    resolveOpenIncidentForMonitor,
    getMonitorIncidents,
    getUserIncidents
};
