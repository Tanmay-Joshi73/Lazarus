const mongoose = require("mongoose");
const { Monitor } = require("../models/monitor.model");
const { Incident } = require("../models/incident.model");
const { ProbeCheck } = require("../models/probeCheck.model");
const { Deployment } = require("../models/deployment.model");
const { IntegrationKey } = require("../models/integrationKey.model");
const { decryptSecret } = require("../utils/encryption.utils");
const renderService = require("./render.service");
const { validateRenderServiceOwnership } = require("./renderOwnership.service");
const probeService = require("../../service/monitor.service");
const { saveProbeCheck, evaluateProbeStatus } = require("./probeCheck.service");
const { resolveOpenIncidentForMonitor } = require("./incident.service");
const { scheduleMonitor } = require("../scheduler/monitor.scheduler");
const { AppError } = require("../utils/errors");

const MAX_AUTO_HEALING_ATTEMPTS = 3;
const AUTO_HEALING_COOLDOWN_MINUTES = 30;
const AUTO_HEALING_COOLDOWN_MS = AUTO_HEALING_COOLDOWN_MINUTES * 60 * 1000;
const RECENT_INCIDENTS_LOOKBACK = 5;
const MIN_MATCHING_INCIDENTS = 3;
const SETUP_AUTH_TTL_MS = 15 * 60 * 1000;
const pendingSetupAuthorizations = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pollUntilRenderServiceActive = async (
    apiKey,
    renderServiceId,
    { pollIntervalMs = 2000, maxPollAttempts = 15 } = {}
) => {
    for (let attempt = 1; attempt <= maxPollAttempts; attempt += 1) {
        let svc;
        try {
            svc = await renderService.retrieveRenderService(apiKey, renderServiceId);
        } catch (err) {
            throw mapRenderRetrievalError(err);
        }

        if (svc?.suspended !== "suspended") {
            return svc;
        }

        if (attempt < maxPollAttempts && pollIntervalMs > 0) {
            await sleep(pollIntervalMs);
        }
    }

    throw new AppError(
        "Timed out waiting for Render service to become active",
        504,
        "RENDER_RESUME_TIMEOUT"
    );
};

const recordSetupResumeAuthorization = (userId, renderServiceId) => {
    const key = `${String(userId)}:${String(renderServiceId)}`;
    pendingSetupAuthorizations.set(key, Date.now() + SETUP_AUTH_TTL_MS);
};

const consumeSetupResumeAuthorization = (userId, renderServiceId) => {
    if (!userId || !renderServiceId) return false;
    const key = `${String(userId)}:${String(renderServiceId)}`;
    const expiresAt = pendingSetupAuthorizations.get(key);
    if (!expiresAt) return false;
    pendingSetupAuthorizations.delete(key);
    return Date.now() <= expiresAt;
};

const extractHostname = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    try {
        return new URL(rawUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
        return null;
    }
};

const extractIncidentStatusCode = (incident) => {
    if (Number.isInteger(incident?.httpStatusCode)) {
        return incident.httpStatusCode;
    }
    if (typeof incident?.cause === "string") {
        const match = incident.cause.match(/Unexpected HTTP status (\d{3})/);
        if (match) {
            return Number.parseInt(match[1], 10);
        }
    }
    return null;
};

const mapRenderRetrievalError = (error) => {
    if (error instanceof AppError) {
        if (error.statusCode === 401) {
            return new AppError("Render API key is invalid or expired", 401, "RENDER_KEY_INVALID");
        }
        if (error.statusCode === 403) {
            return new AppError("Render API access forbidden", 403, "RENDER_API_FORBIDDEN");
        }
        if (error.statusCode === 404) {
            return new AppError("Render service not found", 404, "RENDER_SERVICE_NOT_FOUND");
        }
        if (error.code === "RENDER_RATE_LIMITED" || error.statusCode === 429) {
            return new AppError("Render API rate limit exceeded", 429, "RENDER_API_RATE_LIMITED");
        }
        return new AppError("Render API is unavailable", 503, "RENDER_API_UNAVAILABLE");
    }
    return new AppError("Render API is unavailable", 503, "RENDER_API_UNAVAILABLE");
};

/**
 * Evaluates incident-based recovery eligibility:
 * - Auto-healing must be enabled on the monitor.
 * - Returned application HTTP status code must be in autoHealingStatusCodes.
 * - No active/in-progress AUTO_HEALING Deployment may already exist for the active incident.
 * - At least 3 of the 5 most recent incidents for the monitor must match httpStatusCode.
 */
const evaluateAutoHealingEligibility = async ({
    monitor,
    httpStatusCode,
    incidentId = null
}) => {
    if (!monitor?.autoHealingEnabled) {
        return { eligible: false, reason: "AUTO_HEALING_DISABLED" };
    }

    if (
        !Number.isInteger(httpStatusCode) ||
        !Array.isArray(monitor.autoHealingStatusCodes) ||
        !monitor.autoHealingStatusCodes.includes(httpStatusCode)
    ) {
        return { eligible: false, reason: "STATUS_CODE_NOT_CONFIGURED" };
    }

    let activeIncident = null;
    if (incidentId !== null && incidentId !== undefined) {
        if (!mongoose.Types.ObjectId.isValid(incidentId)) {
            throw new AppError("Invalid incident reference", 400, "INVALID_INCIDENT_REFERENCE");
        }
        activeIncident = await Incident.findOne({
            _id: incidentId,
            monitorId: monitor._id
        }).lean();
        if (!activeIncident) {
            throw new AppError("Incident not found for monitor", 400, "INVALID_INCIDENT_REFERENCE");
        }
    } else {
        activeIncident = await Incident.findOne({
            monitorId: monitor._id,
            status: "OPEN"
        })
            .sort({ startedAt: -1 })
            .lean();
        if (!activeIncident) {
            throw new AppError("No active incident found for monitor", 400, "INVALID_INCIDENT_REFERENCE");
        }
    }

    const existingRecovery = await Deployment.findOne({
        monitorId: monitor._id,
        incidentId: activeIncident._id,
        deploymentType: "AUTO_HEALING",
        status: { $in: ["PENDING", "RESUMING", "DEPLOYING", "VERIFYING"] }
    }).lean();

    if (existingRecovery) {
        return {
            eligible: false,
            reason: "RECOVERY_ALREADY_IN_PROGRESS",
            existingDeploymentId: existingRecovery._id
        };
    }

    const recentIncidents = await Incident.find({ monitorId: monitor._id })
        .sort({ startedAt: -1 })
        .limit(RECENT_INCIDENTS_LOOKBACK)
        .lean();

    const matchingCount = recentIncidents.filter(
        (inc) => extractIncidentStatusCode(inc) === httpStatusCode
    ).length;

    if (matchingCount < MIN_MATCHING_INCIDENTS) {
        // Also allow recovery when the active OPEN incident has accumulated >= 3
        // consecutive matching ProbeChecks for the configured trigger status code.
        const matchingProbesCount =
            activeIncident.status === "OPEN"
                ? await ProbeCheck.countDocuments({
                      monitorId: monitor._id,
                      status: "DOWN",
                      httpStatusCode,
                      checkedAt: { $gte: activeIncident.startedAt }
                  })
                : 0;

        if (matchingProbesCount < MIN_MATCHING_INCIDENTS) {
            return {
                eligible: false,
                reason: "INSUFFICIENT_MATCHING_INCIDENTS",
                matchingCount,
                matchingProbesCount,
                requiredCount: MIN_MATCHING_INCIDENTS
            };
        }
    }

    return {
        eligible: true,
        incident: activeIncident,
        matchingCount
    };
};

/**
 * Concurrency-safe atomic reservation of an auto-healing attempt on the Monitor.
 * - Resets counter to 1 if nextCountdownAt has expired.
 * - Increments counter below 3.
 * - Sets nextCountdownAt = now + 30m when reserving the 3rd attempt.
 * - Blocks if cooldown is active or 3 attempts are already used.
 */
const reserveAutoHealingAttempt = async ({ monitorId, now = new Date() }) => {
    const cooldownDeadline = new Date(now.getTime() + AUTO_HEALING_COOLDOWN_MS);

    // Case 1: Cooldown expired -> atomically reset counter to 1 and clear nextCountdownAt.
    let updated = await Monitor.findOneAndUpdate(
        {
            _id: monitorId,
            nextCountdownAt: { $ne: null, $lte: now }
        },
        {
            $set: {
                autoHealingAttemptCount: 1,
                lastAutoHealingAt: now,
                nextCountdownAt: null
            }
        },
        { returnDocument: "after" }
    );
    if (updated) {
        return updated;
    }

    // Case 2: Attempt 1 or 2 (count < 2, no active countdown).
    updated = await Monitor.findOneAndUpdate(
        {
            _id: monitorId,
            nextCountdownAt: null,
            autoHealingAttemptCount: { $lt: MAX_AUTO_HEALING_ATTEMPTS - 1 }
        },
        {
            $inc: { autoHealingAttemptCount: 1 },
            $set: { lastAutoHealingAt: now }
        },
        { returnDocument: "after" }
    );
    if (updated) {
        return updated;
    }

    // Case 3: 3rd attempt (count === 2, no active countdown) -> set nextCountdownAt = now + 30m.
    updated = await Monitor.findOneAndUpdate(
        {
            _id: monitorId,
            nextCountdownAt: null,
            autoHealingAttemptCount: MAX_AUTO_HEALING_ATTEMPTS - 1
        },
        {
            $set: {
                autoHealingAttemptCount: MAX_AUTO_HEALING_ATTEMPTS,
                lastAutoHealingAt: now,
                nextCountdownAt: cooldownDeadline
            }
        },
        { returnDocument: "after" }
    );
    if (updated) {
        return updated;
    }

    const current = await Monitor.findById(monitorId).lean();
    if (!current) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    if (current.nextCountdownAt && now < current.nextCountdownAt) {
        throw new AppError(
            "Auto-healing cooldown is active",
            429,
            "AUTO_HEALING_COOLDOWN_ACTIVE"
        );
    }

    throw new AppError(
        "Auto-healing attempt limit reached",
        429,
        "AUTO_HEALING_LIMIT_REACHED"
    );
};

/**
 * Evaluates eligibility, reserves a deployment limit slot, creates a Deployment
 * record, revalidates Render service ownership, and inspects the Render service state
 * (without resuming or triggering any deployment).
 */
const evaluateAndPrepareAutoHealing = async ({
    userId = null,
    monitor: suppliedMonitor = null,
    monitorId = null,
    httpStatusCode,
    incidentId = null,
    now = new Date()
}) => {
    const targetMonitorId = suppliedMonitor?._id || monitorId;
    if (!mongoose.Types.ObjectId.isValid(targetMonitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitorQuery = userId ? { _id: targetMonitorId, userId } : { _id: targetMonitorId };
    const monitor = suppliedMonitor && (!userId || String(suppliedMonitor.userId) === String(userId))
        ? suppliedMonitor
        : await Monitor.findOne(monitorQuery).lean();

    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    const eligibility = await evaluateAutoHealingEligibility({
        monitor,
        httpStatusCode,
        incidentId
    });

    if (!eligibility.eligible) {
        return eligibility;
    }

    if (!monitor.renderServiceId) {
        throw new AppError(
            "Monitor is missing a verified Render service ID",
            400,
            "MISSING_RENDER_SERVICE_ID"
        );
    }

    // Reserve attempt atomically BEFORE calling the Render API.
    const reservedMonitor = await reserveAutoHealingAttempt({
        monitorId: monitor._id,
        now
    });

    const deployment = await Deployment.create({
        monitorId: monitor._id,
        incidentId: eligibility.incident._id,
        userId: monitor.userId,
        provider: "RENDER",
        renderServiceId: monitor.renderServiceId,
        deploymentType: "AUTO_HEALING",
        triggerStatusCode: httpStatusCode,
        attemptNumber: reservedMonitor.autoHealingAttemptCount,
        status: "PENDING",
        result: "PENDING",
        startedAt: now
    });

    const markDeploymentFailed = async (reason) => {
        await Deployment.findByIdAndUpdate(deployment._id, {
            $set: {
                status: "FAILED",
                result: "FAILED",
                completedAt: new Date(),
                failureReason: reason
            }
        });
    };

    try {
        const keyFilter = {
            userId: monitor.userId,
            provider: "render",
            status: "VALID"
        };
        if (monitor.integrationKeyId) {
            keyFilter._id = monitor.integrationKeyId;
        }

        const keyDoc = await IntegrationKey.findOne(keyFilter)
            .sort({ createdAt: -1 })
            .select("+encryptedKey +iv +authTag");

        if (!keyDoc) {
            throw new AppError(
                "No valid Render API key connected for this user",
                403,
                "RENDER_KEY_NOT_CONNECTED"
            );
        }

        const apiKey = decryptSecret({
            encryptedKey: keyDoc.encryptedKey,
            iv: keyDoc.iv,
            authTag: keyDoc.authTag
        });

        let service;
        try {
            service = await renderService.retrieveRenderService(apiKey, monitor.renderServiceId);
        } catch (err) {
            throw mapRenderRetrievalError(err);
        }

        await IntegrationKey.updateOne(
            { _id: keyDoc._id },
            { $set: { lastUsedAt: new Date() } }
        );

        const serviceHostname = extractHostname(service?.serviceDetails?.url);
        const monitorHostname = extractHostname(monitor.url);
        if (serviceHostname && monitorHostname && serviceHostname !== monitorHostname) {
            throw new AppError(
                "Render service URL does not match the monitored URL",
                403,
                "SERVICE_OWNERSHIP_MISMATCH"
            );
        }

        const isSuspended = service?.suspended === "suspended";

        const updatedDeployment = await Deployment.findByIdAndUpdate(
            deployment._id,
            {
                $set: {
                    serviceStatusBefore: isSuspended ? "suspended" : "active",
                    resumeRequired: isSuspended,
                    resumeStatus: isSuspended ? "WAITING_CONFIRMATION" : "NOT_REQUIRED",
                    status: "PENDING",
                    result: "PENDING"
                }
            },
            { returnDocument: "after" }
        );

        return {
            eligible: true,
            action: isSuspended ? "CONFIRMATION_REQUIRED" : "READY_FOR_DEPLOYMENT",
            confirmationRequired: isSuspended,
            readyForDeployment: !isSuspended,
            deployment: updatedDeployment,
            service: {
                id: service.id,
                name: service.name,
                suspended: service.suspended || "not_suspended"
            },
            limits: {
                attemptCount: reservedMonitor.autoHealingAttemptCount,
                maxAttempts: MAX_AUTO_HEALING_ATTEMPTS,
                lastAutoHealingAt: reservedMonitor.lastAutoHealingAt,
                nextCountdownAt: reservedMonitor.nextCountdownAt
            }
        };
    } catch (error) {
        const failureCode = error instanceof AppError ? error.code : "RENDER_API_UNAVAILABLE";
        await markDeploymentFailed(failureCode);
        throw error;
    }
};

/**
 * Cancels a deployment waiting on suspended-service confirmation and refunds
 * the reserved attempt because deployment was never initiated.
 */
const declineSuspendedServiceConfirmation = async ({
    userId,
    monitorId,
    deploymentId
}) => {
    if (!mongoose.Types.ObjectId.isValid(deploymentId)) {
        throw new AppError("Invalid deployment ID", 400, "INVALID_DEPLOYMENT_ID");
    }

    const cancelled = await Deployment.findOneAndUpdate(
        {
            _id: deploymentId,
            monitorId,
            userId,
            resumeStatus: "WAITING_CONFIRMATION",
            status: "PENDING"
        },
        {
            $set: {
                status: "CANCELLED",
                result: "CANCELLED",
                completedAt: new Date(),
                failureReason: "User declined suspended service resumption"
            }
        },
        { returnDocument: "after" }
    );

    if (!cancelled) {
        throw new AppError(
            "Pending suspended-service confirmation deployment not found",
            404,
            "DEPLOYMENT_NOT_FOUND"
        );
    }

    // Refund the reserved attempt and clear countdown if this was the 3rd attempt.
    await Monitor.findOneAndUpdate(
        { _id: monitorId, userId, autoHealingAttemptCount: { $gt: 0 } },
        {
            $inc: { autoHealingAttemptCount: -1 },
            $set: { nextCountdownAt: null }
        }
    );

    return cancelled;
};

/**
 * Executes the full Render recovery workflow:
 * 1. Validates eligibility (unless manual trigger) and reserves a limit slot.
 * 2. Retrieves the Render service using the owner's decrypted Render API key.
 * 3. If the service is suspended, resumes it first via Render API.
 * 4. Triggers a Render redeploy and updates the Deployment audit record.
 */
const executeAutoHealing = async ({
    userId = null,
    monitor: suppliedMonitor = null,
    monitorId = null,
    httpStatusCode = null,
    incidentId = null,
    manual = false,
    now = new Date(),
    pollIntervalMs = 2000,
    maxPollAttempts = 15
}) => {
    const targetMonitorId = suppliedMonitor?._id || monitorId;
    if (!mongoose.Types.ObjectId.isValid(targetMonitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitorQuery = userId ? { _id: targetMonitorId, userId } : { _id: targetMonitorId };
    const monitor =
        suppliedMonitor && (!userId || String(suppliedMonitor.userId) === String(userId))
            ? suppliedMonitor
            : await Monitor.findOne(monitorQuery).lean();

    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    if (monitor.currentStatus === "UP") {
        throw new AppError(
            "Auto-healing is disabled while the monitor is UP and healthy",
            400,
            "MONITOR_ALREADY_HEALTHY"
        );
    }

    if (!monitor.renderServiceId) {
        throw new AppError(
            "Monitor is missing a verified Render service ID",
            400,
            "MISSING_RENDER_SERVICE_ID"
        );
    }

    let activeIncidentId = incidentId;
    if (!manual) {
        const eligibility = await evaluateAutoHealingEligibility({
            monitor,
            httpStatusCode,
            incidentId
        });
        if (!eligibility.eligible) {
            return { executed: false, ...eligibility };
        }
        activeIncidentId = eligibility.incident._id;
    } else if (!activeIncidentId) {
        const openInc = await Incident.findOne({ monitorId: monitor._id, status: "OPEN" })
            .sort({ startedAt: -1 })
            .lean();
        activeIncidentId = openInc?._id || null;
    }

    const reservedMonitor = await reserveAutoHealingAttempt({
        monitorId: monitor._id,
        now
    });

    const deployment = await Deployment.create({
        monitorId: monitor._id,
        incidentId: activeIncidentId,
        userId: monitor.userId,
        provider: "RENDER",
        renderServiceId: monitor.renderServiceId,
        deploymentType: manual ? "MANUAL" : "AUTO_HEALING",
        triggerStatusCode: Number.isInteger(httpStatusCode) ? httpStatusCode : null,
        attemptNumber: reservedMonitor.autoHealingAttemptCount,
        status: "PENDING",
        result: "PENDING",
        startedAt: now
    });

    const markDeploymentFailed = async (reason) => {
        await Deployment.findByIdAndUpdate(deployment._id, {
            $set: {
                status: "FAILED",
                result: "FAILED",
                completedAt: new Date(),
                failureReason: reason
            }
        });
    };

    try {
        const keyFilter = {
            userId: monitor.userId,
            provider: "render",
            status: "VALID"
        };
        if (monitor.integrationKeyId) {
            keyFilter._id = monitor.integrationKeyId;
        }

        const keyDoc = await IntegrationKey.findOne(keyFilter)
            .sort({ createdAt: -1 })
            .select("+encryptedKey +iv +authTag");

        if (!keyDoc) {
            throw new AppError(
                "No valid Render API key connected for this user",
                403,
                "RENDER_KEY_NOT_CONNECTED"
            );
        }

        const apiKey = decryptSecret({
            encryptedKey: keyDoc.encryptedKey,
            iv: keyDoc.iv,
            authTag: keyDoc.authTag
        });

        let service;
        try {
            service = await renderService.retrieveRenderService(apiKey, monitor.renderServiceId);
        } catch (err) {
            throw mapRenderRetrievalError(err);
        }

        await IntegrationKey.updateOne(
            { _id: keyDoc._id },
            { $set: { lastUsedAt: new Date() } }
        );

        const serviceHostname = extractHostname(service?.serviceDetails?.url);
        const monitorHostname = extractHostname(monitor.url);
        if (serviceHostname && monitorHostname && serviceHostname !== monitorHostname) {
            throw new AppError(
                "Render service URL does not match the monitored URL",
                403,
                "SERVICE_OWNERSHIP_MISMATCH"
            );
        }

        const wasSuspended = service?.suspended === "suspended";

        if (wasSuspended) {
            if (!manual && !monitor.renderResumeAuthorized) {
                await Deployment.findByIdAndUpdate(deployment._id, {
                    $set: {
                        serviceStatusBefore: "suspended",
                        resumeRequired: true,
                        resumeStatus: "WAITING_CONFIRMATION",
                        status: "FAILED",
                        result: "FAILED",
                        completedAt: new Date(),
                        failureReason: "RENDER_RESUME_NOT_AUTHORIZED"
                    }
                });
                throw new AppError(
                    "Render service is suspended and requires one-time resume authorization",
                    403,
                    "RENDER_RESUME_NOT_AUTHORIZED"
                );
            }

            await Deployment.findByIdAndUpdate(deployment._id, {
                $set: {
                    serviceStatusBefore: "suspended",
                    resumeRequired: true,
                    resumeStatus: "RESUMING",
                    status: "RESUMING"
                }
            });

            try {
                await renderService.resumeRenderService(apiKey, monitor.renderServiceId);
                await pollUntilRenderServiceActive(apiKey, monitor.renderServiceId, {
                    pollIntervalMs,
                    maxPollAttempts
                });
            } catch (err) {
                await Deployment.findByIdAndUpdate(deployment._id, {
                    $set: { resumeStatus: "FAILED" }
                });
                if (err instanceof AppError && err.code === "RENDER_RESUME_TIMEOUT") {
                    throw err;
                }
                throw mapRenderRetrievalError(err);
            }

            await Monitor.updateOne(
                { _id: monitor._id },
                {
                    $set: {
                        renderServiceStatus: "not_suspended",
                        renderServiceVerifiedAt: new Date()
                    }
                }
            );

            await Deployment.findByIdAndUpdate(deployment._id, {
                $set: {
                    resumeStatus: "ACTIVE",
                    status: "DEPLOYING"
                }
            });
        } else {
            await Monitor.updateOne(
                { _id: monitor._id },
                {
                    $set: {
                        renderServiceStatus: "not_suspended",
                        renderServiceVerifiedAt: new Date()
                    }
                }
            );

            await Deployment.findByIdAndUpdate(deployment._id, {
                $set: {
                    serviceStatusBefore: "active",
                    resumeRequired: false,
                    resumeStatus: "NOT_REQUIRED",
                    status: "DEPLOYING"
                }
            });
        }

        let deploy;
        try {
            deploy = await renderService.triggerRenderDeploy(apiKey, monitor.renderServiceId, {});
        } catch (err) {
            throw mapRenderRetrievalError(err);
        }

        const finalDeployment = await Deployment.findByIdAndUpdate(
            deployment._id,
            {
                $set: {
                    renderDeploymentId: deploy?.id || deploy?.deploy?.id || null,
                    serviceStatusAfter: "active",
                    status: "COMPLETED",
                    result: "SUCCESS",
                    completedAt: new Date()
                }
            },
            { returnDocument: "after" }
        );

        return {
            executed: true,
            resumed: wasSuspended,
            deployment: finalDeployment,
            deploy,
            service: {
                id: service.id,
                name: service.name,
                suspended: service.suspended || "not_suspended"
            },
            limits: {
                attemptCount: reservedMonitor.autoHealingAttemptCount,
                maxAttempts: MAX_AUTO_HEALING_ATTEMPTS,
                lastAutoHealingAt: reservedMonitor.lastAutoHealingAt,
                nextCountdownAt: reservedMonitor.nextCountdownAt
            }
        };
    } catch (error) {
        const failureCode = error instanceof AppError ? error.code : "RENDER_API_UNAVAILABLE";
        await markDeploymentFailed(failureCode);
        throw error;
    }
};

/**
 * Inspects the linked Render service state (suspended vs active) for the UI
 * without consuming a deployment attempt.
 */
const inspectMonitorServiceForHeal = async ({ userId, monitorId }) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId }).lean();
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    if (monitor.currentStatus === "UP") {
        throw new AppError(
            "Auto-healing is disabled while the monitor is UP and healthy",
            400,
            "MONITOR_ALREADY_HEALTHY"
        );
    }

    if (!monitor.renderServiceId) {
        throw new AppError(
            "Monitor is missing a verified Render service ID",
            400,
            "MISSING_RENDER_SERVICE_ID"
        );
    }

    const now = new Date();
    if (monitor.nextCountdownAt && now < monitor.nextCountdownAt) {
        throw new AppError(
            "Auto-healing cooldown is active",
            429,
            "AUTO_HEALING_COOLDOWN_ACTIVE"
        );
    }

    const keyFilter = {
        userId: monitor.userId,
        provider: "render",
        status: "VALID"
    };
    if (monitor.integrationKeyId) {
        keyFilter._id = monitor.integrationKeyId;
    }

    const keyDoc = await IntegrationKey.findOne(keyFilter)
        .sort({ createdAt: -1 })
        .select("+encryptedKey +iv +authTag");

    if (!keyDoc) {
        throw new AppError(
            "No valid Render API key connected for this user",
            403,
            "RENDER_KEY_NOT_CONNECTED"
        );
    }

    const apiKey = decryptSecret({
        encryptedKey: keyDoc.encryptedKey,
        iv: keyDoc.iv,
        authTag: keyDoc.authTag
    });

    let service;
    try {
        service = await renderService.retrieveRenderService(apiKey, monitor.renderServiceId);
    } catch (err) {
        throw mapRenderRetrievalError(err);
    }

    await IntegrationKey.updateOne(
        { _id: keyDoc._id },
        { $set: { lastUsedAt: new Date() } }
    );

    const serviceHostname = extractHostname(service?.serviceDetails?.url);
    const monitorHostname = extractHostname(monitor.url);
    if (serviceHostname && monitorHostname && serviceHostname !== monitorHostname) {
        throw new AppError(
            "Render service URL does not match the monitored URL",
            403,
            "SERVICE_OWNERSHIP_MISMATCH"
        );
    }

    const isSuspended = service?.suspended === "suspended";

    return {
        isSuspended,
        service: {
            id: service.id,
            name: service.name,
            suspended: service.suspended || "not_suspended",
            url: service?.serviceDetails?.url || null
        },
        limits: {
            attemptCount: monitor.autoHealingAttemptCount || 0,
            maxAttempts: MAX_AUTO_HEALING_ATTEMPTS,
            lastAutoHealingAt: monitor.lastAutoHealingAt || null,
            nextCountdownAt: monitor.nextCountdownAt || null
        }
    };
};

/**
 * Sends a wake-up / verification ping to the monitored URL. When the service
 * responds UP, marks the Deployment COMPLETED, resolves any OPEN incident,
 * re-activates the Monitor, and restarts scheduled probe checking.
 */
const verifyPingAndResumeMonitoring = async ({
    userId,
    monitorId,
    deploymentId = null,
    renderDeploymentId = null
}) => {
    if (!mongoose.Types.ObjectId.isValid(monitorId)) {
        throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
    }

    const monitor = await Monitor.findOne({ _id: monitorId, userId });
    if (!monitor) {
        throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
    }

    let deployStatus = null;
    if (renderDeploymentId && monitor.renderServiceId) {
        try {
            const keyDoc = await IntegrationKey.findOne({
                userId: monitor.userId,
                provider: "render",
                status: "VALID",
                ...(monitor.integrationKeyId ? { _id: monitor.integrationKeyId } : {})
            })
                .sort({ createdAt: -1 })
                .select("+encryptedKey +iv +authTag");

            if (keyDoc) {
                const apiKey = decryptSecret({
                    encryptedKey: keyDoc.encryptedKey,
                    iv: keyDoc.iv,
                    authTag: keyDoc.authTag
                });
                const dep = await renderService.retrieveRenderDeploy(
                    apiKey,
                    monitor.renderServiceId,
                    renderDeploymentId
                );
                deployStatus = dep?.status || null;
            }
        } catch {
            // Non-fatal: still perform the HTTP ping below.
        }
    }

    const checkedAt = new Date();
    const probeResult = await probeService.probeUrl(monitor.url);
    const isUp = evaluateProbeStatus(probeResult, monitor.expectedStatusCodes);

    if (!isUp) {
        return {
            isUp: false,
            statusCode: probeResult.status ?? null,
            error: probeResult.error || null,
            responseTime: probeResult.responseTime ?? null,
            deployStatus,
            monitoringResumed: false
        };
    }

    const baseIntervalMs = Math.max(10 * 1000, (monitor.interval || 60) * 1000);
    const updatedMonitor = await Monitor.findByIdAndUpdate(
        monitor._id,
        {
            $set: {
                isActive: true,
                currentStatus: "UP",
                lastCheckedAt: checkedAt,
                lastResponseTime: probeResult.responseTime ?? null,
                consecutiveFailures: 0,
                retryStrategy: "NORMAL",
                nextCheckAt: new Date(checkedAt.getTime() + baseIntervalMs),
                currentFailureCode: null,
                currentFailureCategory: null,
                currentFailureMessage: null,
                currentFailureSeverity: null,
                currentFailureConfidence: null
            }
        },
        { returnDocument: "after" }
    );

    await saveProbeCheck(monitor, probeResult, checkedAt, null, null);
    await resolveOpenIncidentForMonitor({
        monitorId: monitor._id,
        resolvedAt: checkedAt
    });

    if (deploymentId && mongoose.Types.ObjectId.isValid(deploymentId)) {
        await Deployment.findOneAndUpdate(
            { _id: deploymentId, monitorId: monitor._id, userId },
            {
                $set: {
                    status: "COMPLETED",
                    result: "SUCCESS",
                    serviceStatusAfter: "active",
                    completedAt: checkedAt
                }
            }
        );
    }

    scheduleMonitor(updatedMonitor);

    return {
        isUp: true,
        statusCode: probeResult.status ?? null,
        responseTime: probeResult.responseTime ?? null,
        deployStatus: deployStatus || "live",
        monitoringResumed: true,
        monitor: updatedMonitor
    };
};

/**
 * One-time user authorization during Auto-Healing setup:
 * 1. Verifies Monitor ownership (when monitorId is provided) and Render service ownership.
 * 2. Retrieves current Render service state.
 * 3. If suspended, resumes it and polls until Render reports it active (without deploying).
 * 4. Persists renderResumeAuthorized = true on the Monitor (or records setup authorization
 *    server-side for immediate new-monitor creation).
 */
const authorizeAndResumeForSetup = async ({
    userId,
    monitorId = null,
    url = null,
    renderServiceId = null,
    integrationKeyId = null,
    pollIntervalMs = 2000,
    maxPollAttempts = 15
}) => {
    let targetUrl = url;
    let targetServiceId = renderServiceId;
    let targetKeyId = integrationKeyId;
    let existingMonitor = null;

    if (monitorId) {
        if (!mongoose.Types.ObjectId.isValid(monitorId)) {
            throw new AppError("Invalid monitor ID", 400, "INVALID_MONITOR_ID");
        }
        existingMonitor = await Monitor.findOne({ _id: monitorId, userId });
        if (!existingMonitor) {
            throw new AppError("Monitor not found", 404, "MONITOR_NOT_FOUND");
        }
        targetUrl = existingMonitor.url;
        targetServiceId = existingMonitor.renderServiceId || renderServiceId;
        targetKeyId = existingMonitor.integrationKeyId || integrationKeyId;
    }

    if (!targetUrl) {
        throw new AppError("Monitor URL is required", 400, "VALIDATION_ERROR");
    }

    const ownership = await validateRenderServiceOwnership({
        userId,
        url: targetUrl,
        integrationId: targetKeyId
    });

    if (!ownership.isRenderService || !ownership.isAuthorized) {
        const statusCode =
            ownership.reason === "RENDER_API_RATE_LIMITED"
                ? 429
                : ownership.reason === "RENDER_API_UNAVAILABLE"
                  ? 503
                  : 403;
        throw new AppError(
            "Render service ownership could not be verified with your connected Render API key",
            statusCode,
            ownership.reason || "SERVICE_NOT_ACCESSIBLE"
        );
    }

    if (targetServiceId && targetServiceId !== ownership.renderServiceId) {
        throw new AppError(
            "Provided Render service ID does not match the monitored URL",
            400,
            "SERVICE_URL_MISMATCH"
        );
    }

    const keyDoc = await IntegrationKey.findOne({
        _id: ownership.integrationKeyId,
        userId,
        provider: "render",
        status: "VALID"
    }).select("+encryptedKey +iv +authTag");

    if (!keyDoc) {
        throw new AppError(
            "No valid Render API key connected for this user",
            403,
            "RENDER_KEY_NOT_CONNECTED"
        );
    }

    const apiKey = decryptSecret({
        encryptedKey: keyDoc.encryptedKey,
        iv: keyDoc.iv,
        authTag: keyDoc.authTag
    });

    let service;
    try {
        service = await renderService.retrieveRenderService(apiKey, ownership.renderServiceId);
    } catch (err) {
        throw mapRenderRetrievalError(err);
    }

    let resumed = false;
    if (service?.suspended === "suspended") {
        try {
            await renderService.resumeRenderService(apiKey, ownership.renderServiceId);
            service = await pollUntilRenderServiceActive(apiKey, ownership.renderServiceId, {
                pollIntervalMs,
                maxPollAttempts
            });
            resumed = true;
        } catch (err) {
            if (err instanceof AppError && err.code === "RENDER_RESUME_TIMEOUT") {
                throw err;
            }
            throw mapRenderRetrievalError(err);
        }
    }

    const verifiedAt = new Date();
    if (existingMonitor) {
        await Monitor.updateOne(
            { _id: existingMonitor._id, userId },
            {
                $set: {
                    renderResumeAuthorized: true,
                    autoHealingEnabled: true,
                    renderServiceId: ownership.renderServiceId,
                    integrationKeyId: ownership.integrationKeyId,
                    renderServiceStatus: service?.suspended || "not_suspended",
                    renderServiceVerifiedAt: verifiedAt
                }
            }
        );
    } else {
        recordSetupResumeAuthorization(userId, ownership.renderServiceId);
    }

    return {
        authorized: true,
        resumed,
        renderServiceId: ownership.renderServiceId,
        serviceName: ownership.serviceName,
        integrationKeyId: ownership.integrationKeyId,
        serviceStatus: service?.suspended || "not_suspended",
        verifiedAt,
        message: "Render service resumed successfully. Auto-Healing is now enabled."
    };
};

module.exports = {
    MAX_AUTO_HEALING_ATTEMPTS,
    AUTO_HEALING_COOLDOWN_MINUTES,
    AUTO_HEALING_COOLDOWN_MS,
    RECENT_INCIDENTS_LOOKBACK,
    MIN_MATCHING_INCIDENTS,
    evaluateAutoHealingEligibility,
    reserveAutoHealingAttempt,
    evaluateAndPrepareAutoHealing,
    executeAutoHealing,
    inspectMonitorServiceForHeal,
    verifyPingAndResumeMonitoring,
    declineSuspendedServiceConfirmation,
    authorizeAndResumeForSetup,
    consumeSetupResumeAuthorization
};

