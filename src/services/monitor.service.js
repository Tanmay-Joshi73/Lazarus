const mongoose = require("mongoose");
const { Monitor } = require("../models/monitor.model");
const { Incident } = require("../models/incident.model");
const { ProbeCheck } = require("../models/probeCheck.model");
const { IncidentDiagnostic } = require("../models/incidentDiagnostic.model");
const { Deployment } = require("../models/deployment.model");
const probeService = require("../../service/monitor.service");
const { supportsTransactions } = require("../config/database");
const { AppError } = require("../utils/errors");
const {
    openIncidentForMonitor,
    resolveOpenIncidentForMonitor
} = require("./incident.service");
const {
    saveProbeCheck,
    evaluateProbeStatus
} = require("./probeCheck.service");
const { classifyFailure } = require("./failureClassifier.service");
const {
    computeAdaptiveSchedule,
    checkRepeatedIssueInWindow
} = require("./adaptiveMonitoring.service");
const {
    scheduleMonitor,
    rescheduleMonitor,
    unscheduleMonitor
} = require("../scheduler/monitor.scheduler");
const {
    analyzeAndSaveIncidentDiagnostic,
    getLiveMonitorDiagnostics
} = require("./diagnosticEngine.service");
const { executeAutoHealing } = require("./autoHealing.service");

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

/**
 * Runs a function inside a MongoDB transaction when supported (replica set / mongos),
 * or executes directly without a session on standalone MongoDB deployments.
 */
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

/**
 * Executes an end-to-end monitoring check for a monitor:
 * 1. Runs the SSRF-protected probeUrl() engine
 * 2. Classifies any failure and computes adaptive backoff / auto-stop
 * 3. Atomically updates Monitor state, appends a ProbeCheck, and transitions Incidents
 * 4. Triggers rule-based IncidentDiagnostic analysis on new incidents or milestones
 */
const executeProbeForMonitor = async (monitor, { rdapLookup } = {}) => {
    const probeResult = await probeService.probeUrl(monitor.url);
    const checkedAt = new Date();
    const isUp = evaluateProbeStatus(probeResult, monitor.expectedStatusCodes);
    const responseTime = probeResult.responseTime ?? null;

    const classification = isUp
        ? null
        : await classifyFailure({ probeResult, monitor, rdapLookup });

    const windowCheck = isUp
        ? { shouldStop: false }
        : await checkRepeatedIssueInWindow({
              monitor,
              classification,
              now: checkedAt
          });

    const adaptive = computeAdaptiveSchedule({
        monitor,
        isUp,
        classification,
        probeResult,
        now: checkedAt
    });

    const isConfiguredForAutoHealing = Boolean(
        monitor.autoHealingEnabled &&
            monitor.renderServiceId &&
            Number.isInteger(probeResult.status) &&
            Array.isArray(monitor.autoHealingStatusCodes) &&
            monitor.autoHealingStatusCodes.includes(probeResult.status)
    );

    // Do not auto-pause a monitor for repeated failures when auto-healing is
    // configured for that HTTP status code so recovery can execute and verify.
    if (windowCheck.shouldStop && !isConfiguredForAutoHealing) {
        adaptive.shouldAutoPause = true;
        adaptive.isActive = false;
        adaptive.nextStatus = "NEEDS_ATTENTION";
        adaptive.retryStrategy = "MANUAL";
        adaptive.nextCheckAt = null;
        adaptive.nextIntervalMs = null;
    }

    const result = await runWithOptionalTransaction(async (session) => {
        const queryOptions = { returnDocument: "before", ...(session ? { session } : {}) };
        const previousMonitor = await Monitor.findByIdAndUpdate(
            monitor._id,
            {
                $set: {
                    currentStatus: adaptive.nextStatus,
                    isActive: adaptive.isActive,
                    lastCheckedAt: checkedAt,
                    lastResponseTime: responseTime,
                    consecutiveFailures: adaptive.consecutiveFailures,
                    nextCheckAt: adaptive.nextCheckAt,
                    retryStrategy: adaptive.retryStrategy,
                    ...adaptive.failureFields
                }
            },
            queryOptions
        );

        if (!previousMonitor) {
            return null;
        }

        const probeCheck = await saveProbeCheck(
            monitor,
            probeResult,
            checkedAt,
            session,
            classification
        );

        const wasDown =
            previousMonitor.currentStatus === "DOWN" ||
            previousMonitor.currentStatus === "NEEDS_ATTENTION";

        let incidentForDiagnostics = null;
        let shouldAnalyzeDiagnostics = false;

        if (!isUp && !wasDown) {
            const cause = classification?.message || formatProbeFailureCause(probeResult);
            incidentForDiagnostics = await openIncidentForMonitor({
                monitorId: monitor._id,
                cause,
                failureCategory: classification?.category || null,
                failureCode: classification?.code || null,
                httpStatusCode: probeResult.status ?? null,
                startedAt: checkedAt,
                session
            });
            shouldAnalyzeDiagnostics = true;
        } else if (!isUp && wasDown) {
            const codeChanged =
                previousMonitor.currentFailureCode !== (classification?.code || null);
            const hitMilestone =
                adaptive.consecutiveFailures === 3 || adaptive.consecutiveFailures === 5;
            if (codeChanged || hitMilestone) {
                incidentForDiagnostics = await Incident.findOne(
                    { monitorId: monitor._id, status: "OPEN" },
                    null,
                    session ? { session } : undefined
                );
                shouldAnalyzeDiagnostics = Boolean(incidentForDiagnostics);
            }
        } else if (isUp && wasDown) {
            await resolveOpenIncidentForMonitor({
                monitorId: monitor._id,
                resolvedAt: checkedAt,
                session
            });
        }

        const updatedMonitor = await Monitor.findById(
            monitor._id,
            null,
            session ? { session } : undefined
        );

        return { updatedMonitor, probeCheck, incidentForDiagnostics, shouldAnalyzeDiagnostics };
    });

    const finalMonitor = result?.updatedMonitor || null;
    if (finalMonitor && result?.shouldAnalyzeDiagnostics && result?.incidentForDiagnostics) {
        await analyzeAndSaveIncidentDiagnostic({
            monitor: finalMonitor,
            incident: result.incidentForDiagnostics
        });
    }
    if (finalMonitor) {
        if (adaptive.shouldAutoPause || !finalMonitor.isActive) {
            unscheduleMonitor(finalMonitor._id);
        } else {
            rescheduleMonitor(finalMonitor);
        }
    }

    let autoHealingDecision = null;
    if (
        !isUp &&
        finalMonitor?.autoHealingEnabled &&
        finalMonitor?.renderServiceId &&
        Number.isInteger(probeResult.status)
    ) {
        try {
            autoHealingDecision = await executeAutoHealing({
                monitor: finalMonitor,
                httpStatusCode: probeResult.status,
                now: checkedAt
            });
        } catch (err) {
            autoHealingDecision = {
                executed: false,
                error: err.code || err.message
            };
        }
    }

    return {
        monitor: finalMonitor,
        probeCheck: result?.probeCheck || null,
        probeResult,
        classification,
        adaptive,
        autoHealingDecision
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
        lastResponseTime: null,
        autoHealingEnabled: data.autoHealingEnabled,
        autoHealingStatusCodes: data.autoHealingStatusCodes,
        renderServiceId: data.renderServiceId || null,
        integrationKeyId: data.integrationKeyId || null,
        renderResumeAuthorized: Boolean(data.renderResumeAuthorized),
        renderServiceStatus: data.renderServiceStatus || null,
        renderServiceVerifiedAt: data.renderServiceVerifiedAt || null
    });

    const { monitor: updatedMonitor, probeResult } = await executeProbeForMonitor(monitor);
    const finalMonitor = updatedMonitor || monitor;
    scheduleMonitor(finalMonitor);

    return {
        monitor: finalMonitor,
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
            autoHealingEnabled: m.autoHealingEnabled ?? false,
            autoHealingStatusCodes: m.autoHealingStatusCodes || [],
            renderServiceId: m.renderServiceId || null,
            integrationKeyId: m.integrationKeyId || null,
            renderResumeAuthorized: m.renderResumeAuthorized ?? false,
            renderServiceStatus: m.renderServiceStatus || null,
            renderServiceVerifiedAt: m.renderServiceVerifiedAt || null,
            autoHealingAttemptCount: m.autoHealingAttemptCount || 0,
            lastAutoHealingAt: m.lastAutoHealingAt || null,
            nextCountdownAt: m.nextCountdownAt || null,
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
        currentFailureCategory: monitor.currentFailureCategory || null,
        currentFailureCode: monitor.currentFailureCode || null,
        currentFailureMessage: monitor.currentFailureMessage || null,
        severity: monitor.currentFailureSeverity || null,
        confidence: monitor.currentFailureConfidence || null,
        consecutiveFailures: monitor.consecutiveFailures || 0,
        nextCheckAt: monitor.nextCheckAt || null,
        retryStrategy: monitor.retryStrategy || "NORMAL",
        autoPauseEnabled: monitor.autoPauseEnabled ?? true,
        autoPauseThreshold: monitor.autoPauseThreshold ?? 6,
        autoHealingEnabled: monitor.autoHealingEnabled ?? false,
        autoHealingStatusCodes: monitor.autoHealingStatusCodes || [],
        renderServiceId: monitor.renderServiceId || null,
        integrationKeyId: monitor.integrationKeyId || null,
        renderResumeAuthorized: monitor.renderResumeAuthorized ?? false,
        renderServiceStatus: monitor.renderServiceStatus || null,
        renderServiceVerifiedAt: monitor.renderServiceVerifiedAt || null,
        autoHealingAttemptCount: monitor.autoHealingAttemptCount || 0,
        lastAutoHealingAt: monitor.lastAutoHealingAt || null,
        nextCountdownAt: monitor.nextCountdownAt || null,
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
        "isActive",
        "autoPauseEnabled",
        "autoPauseThreshold",
        "autoHealingEnabled",
        "autoHealingStatusCodes",
        "renderServiceId",
        "integrationKeyId"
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

    rescheduleMonitor(monitor);
    return monitor;
};

const deleteMonitor = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const deletedMonitor = await runWithOptionalTransaction(async (session) => {
        const sessionOpt = session ? { session } : undefined;

        // Verify ownership before removing dependent records so unauthorized
        // callers never trigger cascade deletions and non-transactional failures
        // abort before the Monitor document itself is removed.
        const existingMonitor = await Monitor.findOne(
            { _id: monitorId, userId },
            "_id",
            sessionOpt
        );

        if (!existingMonitor) {
            return null;
        }

        await Promise.all([
            Incident.deleteMany({ monitorId: existingMonitor._id }, sessionOpt),
            ProbeCheck.deleteMany({ monitorId: existingMonitor._id }, sessionOpt),
            IncidentDiagnostic.deleteMany({ monitorId: existingMonitor._id }, sessionOpt),
            Deployment.deleteMany({ monitorId: existingMonitor._id }, sessionOpt)
        ]);

        return Monitor.findOneAndDelete(
            { _id: existingMonitor._id, userId },
            sessionOpt
        );
    });

    if (!deletedMonitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    unscheduleMonitor(deletedMonitor._id);
    return deletedMonitor;
};

const getMonitorDiagnostics = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const [latestProbe, liveDiagnostics] = await Promise.all([
        ProbeCheck.findOne({ monitorId: monitor._id })
            .sort({ checkedAt: -1 })
            .lean(),
        getLiveMonitorDiagnostics({ monitor })
    ]);

    return {
        monitorId: monitor._id,
        name: monitor.name,
        url: monitor.url,
        isActive: monitor.isActive,
        currentStatus: monitor.currentStatus,
        currentFailureCategory: monitor.currentFailureCategory || null,
        currentFailureCode: monitor.currentFailureCode || null,
        currentFailureMessage: monitor.currentFailureMessage || null,
        severity: monitor.currentFailureSeverity || null,
        confidence: monitor.currentFailureConfidence || null,
        consecutiveFailures: monitor.consecutiveFailures || 0,
        nextCheckAt: monitor.nextCheckAt || null,
        retryStrategy: monitor.retryStrategy || "NORMAL",
        autoPauseEnabled: monitor.autoPauseEnabled ?? true,
        autoPauseThreshold: monitor.autoPauseThreshold ?? 6,
        autoHealingEnabled: monitor.autoHealingEnabled ?? false,
        autoHealingStatusCodes: monitor.autoHealingStatusCodes || [],
        lastCheckedAt: monitor.lastCheckedAt,
        lastResponseTime: monitor.lastResponseTime,
        diagnosticReport: liveDiagnostics.report,
        performanceAnalysis: liveDiagnostics.performanceAnalysis,
        latestProbe: latestProbe
            ? {
                  id: latestProbe._id,
                  status: latestProbe.status,
                  httpStatusCode: latestProbe.httpStatusCode,
                  responseTime: latestProbe.responseTime,
                  errorType: latestProbe.errorType,
                  errorMessage: latestProbe.errorMessage,
                  failureCategory: latestProbe.failureCategory || null,
                  failureCode: latestProbe.failureCode || null,
                  failureMessage: latestProbe.failureMessage || null,
                  severity: latestProbe.severity || null,
                  confidence: latestProbe.confidence || null,
                  retryRecommended: latestProbe.retryRecommended ?? true,
                  checkedAt: latestProbe.checkedAt
              }
            : null
    };
};

module.exports = {
    createMonitor,
    getUserMonitors,
    getMonitorDetails,
    getMonitorDiagnostics,
    updateMonitor,
    deleteMonitor,
    executeProbeForMonitor,
    evaluateProbeStatus
};
