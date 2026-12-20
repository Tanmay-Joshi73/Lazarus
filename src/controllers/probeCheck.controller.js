const probeCheckService = require("../services/probeCheck.service");
const { AppError } = require("../utils/errors");

const parsePagination = (query) => {
    let page = 1;
    let limit = 20;

    if (query.page !== undefined) {
        const parsedPage = Number(query.page);
        if (!Number.isInteger(parsedPage) || parsedPage < 1) {
            throw new AppError("Query parameter 'page' must be a positive integer", 400, "INVALID_PAGINATION");
        }
        page = parsedPage;
    }

    if (query.limit !== undefined) {
        const parsedLimit = Number(query.limit);
        if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
            throw new AppError("Query parameter 'limit' must be a positive integer", 400, "INVALID_PAGINATION");
        }
        limit = Math.min(100, parsedLimit);
    }

    return { page, limit };
};

const handleError = (res, error, context) => {
    if (error instanceof AppError) {
        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    console.error(`${context} error:`, error);
    return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Internal server error"
    });
};

const getMonitorProbeChecks = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query);
        const monitorId = req.params.monitorId || req.params.id;
        const { from, to } = req.query;

        const result = await probeCheckService.getMonitorProbeChecks({
            userId: req.user._id,
            monitorId,
            page,
            limit,
            from,
            to
        });

        return res.status(200).json({
            success: true,
            data: result.probeChecks,
            monitor: result.monitor,
            pagination: result.pagination
        });
    } catch (error) {
        return handleError(res, error, "Get monitor probe checks");
    }
};

const getLatestProbeCheck = async (req, res) => {
    try {
        const monitorId = req.params.monitorId || req.params.id;

        const result = await probeCheckService.getLatestMonitorProbeCheck({
            userId: req.user._id,
            monitorId
        });

        return res.status(200).json({
            success: true,
            data: result.probeCheck,
            monitor: result.monitor
        });
    } catch (error) {
        return handleError(res, error, "Get latest probe check");
    }
};

module.exports = {
    getMonitorProbeChecks,
    getLatestProbeCheck
};

