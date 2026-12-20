const {
    createMonitorSchema,
    updateMonitorSchema,
    validateAndNormalizeUrl
} = require("../validators/monitor.validator");
const monitorService = require("../services/monitor.service");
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

        const result = await monitorService.createMonitor({
            userId: req.user._id,
            data: {
                ...parsed.data,
                url: normalizedUrl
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

module.exports = {
    createMonitor,
    getMonitors,
    getMonitorById,
    getMonitorDiagnostics,
    updateMonitor,
    deleteMonitor
};

