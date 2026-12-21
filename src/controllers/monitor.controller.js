const {
    createMonitorSchema,
    updateMonitorSchema,
    detectProviderSchema,
    validateAndNormalizeUrl
} = require("../validators/monitor.validator");
const monitorService = require("../services/monitor.service");
const { detectMonitorProvider } = require("../utils/providerDetector.utils");
const { validateRenderServiceOwnership } = require("../services/renderOwnership.service");
const {
    evaluateAndPrepareAutoHealing,
    executeAutoHealing,
    inspectMonitorServiceForHeal,
    verifyPingAndResumeMonitoring,
    declineSuspendedServiceConfirmation,
    authorizeAndResumeForSetup,
    consumeSetupResumeAuthorization
} = require("../services/autoHealing.service");
const { RequestValidationError } = require("../../utls/request.validator");
const { AppError } = require("../utils/errors");

const parsePagination = (query) => {
    const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 20));
    return { page, limit };
};

const handleError = (res, error, context) => {
    if (error instanceof RequestValidationError) {
        return res.status(400).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    if (error instanceof AppError) {
        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    if (error.name === "ValidationError") {
        const firstMessage = Object.values(error.errors)[0]?.message || "Validation failed";
        return res.status(400).json({
            success: false,
            code: "VALIDATION_ERROR",
            message: firstMessage
        });
    }

    console.error(`${context} error:`, error);
    return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Internal server error"
    });
};

const enforceRenderOwnershipIfRequested = async ({
    userId,
    url,
    autoHealingEnabled,
    renderServiceId,
    integrationKeyId
}) => {
    if (!autoHealingEnabled && !renderServiceId && !integrationKeyId) {
        return;
    }

    const ownership = await validateRenderServiceOwnership({
        userId,
        url,
        integrationId: integrationKeyId
    });

    if (!ownership.isRenderService) {
        throw new AppError(
            "Auto-healing is only available for verified Render services",
            400,
            "SERVICE_NOT_ACCESSIBLE"
        );
    }

    if (!ownership.isAuthorized) {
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

    if (renderServiceId && renderServiceId !== ownership.renderServiceId) {
        throw new AppError(
            "Provided Render service ID does not match the monitored URL",
            400,
            "SERVICE_URL_MISMATCH"
        );
    }

    return ownership;
};

const createMonitor = async (req, res) => {
    try {
        const parsed = createMonitorSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const normalizedUrl = validateAndNormalizeUrl(parsed.data.url);

        const ownership = await enforceRenderOwnershipIfRequested({
            userId: req.user._id,
            url: normalizedUrl,
            autoHealingEnabled: parsed.data.autoHealingEnabled,
            renderServiceId: parsed.data.renderServiceId,
            integrationKeyId: parsed.data.integrationKeyId
        });

        const resolvedServiceId =
            parsed.data.renderServiceId || ownership?.renderServiceId || null;
        const setupResumeAuthorized =
            Boolean(parsed.data.autoHealingEnabled && resolvedServiceId) &&
            consumeSetupResumeAuthorization(req.user._id, resolvedServiceId);

        const result = await monitorService.createMonitor({
            userId: req.user._id,
            data: {
                ...parsed.data,
                url: normalizedUrl,
                autoHealingEnabled: parsed.data.autoHealingEnabled,
                autoHealingStatusCodes: parsed.data.autoHealingStatusCodes,
                renderServiceId: resolvedServiceId,
                integrationKeyId:
                    parsed.data.integrationKeyId || ownership?.integrationKeyId || null,
                renderResumeAuthorized: setupResumeAuthorized,
                renderServiceStatus: ownership?.serviceStatus || null,
                renderServiceVerifiedAt: ownership ? new Date() : null
            }
        });

        return res.status(201).json({
            success: true,
            message: "Monitor created and initial probe completed",
            data: {
                monitor: result.monitor,
                initialProbe: result.initialProbe
            }
        });
    } catch (error) {
        return handleError(res, error, "Create monitor");
    }
};

const getMonitors = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query);
        const result = await monitorService.getUserMonitors({
            userId: req.user._id,
            page,
            limit
        });

        return res.status(200).json({
            success: true,
            data: result.monitors,
            pagination: result.pagination
        });
    } catch (error) {
        return handleError(res, error, "Get monitors");
    }
};

const getMonitorById = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query);
        const details = await monitorService.getMonitorDetails({
            userId: req.user._id,
            monitorId: req.params.id,
            page,
            limit
        });

        return res.status(200).json({
            success: true,
            data: details
        });
    } catch (error) {
        return handleError(res, error, "Get monitor details");
    }
};

const updateMonitor = async (req, res) => {
    try {
        const parsed = updateMonitorSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const updates = { ...parsed.data };
        if (updates.url !== undefined) {
            updates.url = validateAndNormalizeUrl(updates.url);
        }

        if (
            updates.autoHealingEnabled ||
            updates.renderServiceId ||
            updates.integrationKeyId
        ) {
            let targetUrl = updates.url;
            if (!targetUrl) {
                const existing = await monitorService.getMonitorDetails({
                    userId: req.user._id,
                    monitorId: req.params.id
                });
                targetUrl = existing.url;
            }
            await enforceRenderOwnershipIfRequested({
                userId: req.user._id,
                url: targetUrl,
                autoHealingEnabled: updates.autoHealingEnabled,
                renderServiceId: updates.renderServiceId,
                integrationKeyId: updates.integrationKeyId
            });
        }

        const monitor = await monitorService.updateMonitor({
            userId: req.user._id,
            monitorId: req.params.id,
            updates
        });

        return res.status(200).json({
            success: true,
            message: "Monitor updated successfully",
            data: monitor
        });
    } catch (error) {
        return handleError(res, error, "Update monitor");
    }
};

const deleteMonitor = async (req, res) => {
    try {
        await monitorService.deleteMonitor({
            userId: req.user._id,
            monitorId: req.params.id
        });

        return res.status(200).json({
            success: true,
            message: "Monitor and associated incidents deleted successfully"
        });
    } catch (error) {
        return handleError(res, error, "Delete monitor");
    }
};

const getMonitorDiagnostics = async (req, res) => {
    try {
        const diagnostics = await monitorService.getMonitorDiagnostics({
            userId: req.user._id,
            monitorId: req.params.id
        });

        return res.status(200).json({
            success: true,
            data: diagnostics
        });
    } catch (error) {
        return handleError(res, error, "Get monitor diagnostics");
    }
};

const detectProvider = async (req, res) => {
    try {
        const parsed = detectProviderSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const result = detectMonitorProvider(parsed.data.url);

        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        return handleError(res, error, "Detect provider");
    }
};

const validateRenderService = async (req, res) => {
    try {
        const parsed = detectProviderSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const data = await validateRenderServiceOwnership({
            userId: req.user._id,
            url: parsed.data.url,
            integrationId: parsed.data.integrationId
        });

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error, "Validate Render service");
    }
};

const evaluateAutoHealing = async (req, res) => {
    try {
        const httpStatusCode = Number(req.body?.httpStatusCode);
        const incidentId = req.body?.incidentId ?? null;

        const data = await evaluateAndPrepareAutoHealing({
            userId: req.user._id,
            monitorId: req.params.id,
            httpStatusCode,
            incidentId
        });

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error, "Evaluate auto-healing");
    }
};

const declineAutoHealingConfirmation = async (req, res) => {
    try {
        const data = await declineSuspendedServiceConfirmation({
            userId: req.user._id,
            monitorId: req.params.id,
            deploymentId: req.params.deploymentId
        });

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error, "Decline auto-healing confirmation");
    }
};

const triggerManualHeal = async (req, res) => {
    try {
        const data = await executeAutoHealing({
            userId: req.user._id,
            monitorId: req.params.id,
            manual: true
        });

        return res.status(200).json({
            success: true,
            message: data.resumed
                ? "Suspended Render service resumed and redeploy triggered"
                : "Render redeploy triggered",
            data
        });
    } catch (error) {
        return handleError(res, error, "Trigger manual heal");
    }
};

const inspectHealService = async (req, res) => {
    try {
        const data = await inspectMonitorServiceForHeal({
            userId: req.user._id,
            monitorId: req.params.id
        });

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error, "Inspect heal service");
    }
};

const verifyHealPing = async (req, res) => {
    try {
        const data = await verifyPingAndResumeMonitoring({
            userId: req.user._id,
            monitorId: req.params.id,
            deploymentId: req.body?.deploymentId || null,
            renderDeploymentId: req.body?.renderDeploymentId || null
        });

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        return handleError(res, error, "Verify heal ping");
    }
};

const authorizeSetupResume = async (req, res) => {
    try {
        const data = await authorizeAndResumeForSetup({
            userId: req.user._id,
            monitorId: req.params.id || null,
            url: req.body?.url || null,
            renderServiceId: req.body?.renderServiceId || null,
            integrationKeyId: req.body?.integrationKeyId || null
        });

        return res.status(200).json({
            success: true,
            message: data.message,
            data
        });
    } catch (error) {
        return handleError(res, error, "Authorize setup resume");
    }
};

module.exports = {
    createMonitor,
    getMonitors,
    getMonitorById,
    getMonitorDiagnostics,
    updateMonitor,
    deleteMonitor,
    detectProvider,
    validateRenderService,
    evaluateAutoHealing,
    declineAutoHealingConfirmation,
    triggerManualHeal,
    inspectHealService,
    verifyHealPing,
    authorizeSetupResume
};

