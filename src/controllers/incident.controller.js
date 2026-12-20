const incidentService = require("../services/incident.service");
const { AppError } = require("../utils/errors");

const parsePagination = (query) => {
    const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 20));
    return { page, limit };
};

const getMonitorIncidents = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query);
        const result = await incidentService.getMonitorIncidents({
            userId: req.user._id,
            monitorId: req.params.id,
            page,
            limit
        });

        return res.status(200).json({
            success: true,
            data: result.incidents,
            monitor: result.monitor,
            pagination: result.pagination
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error("Get monitor incidents error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const getAllUserIncidents = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query);
        const status = typeof req.query.status === "string" ? req.query.status : undefined;

        const result = await incidentService.getUserIncidents({
            userId: req.user._id,
            status,
            page,
            limit
        });

        return res.status(200).json({
            success: true,
            data: result.incidents,
            pagination: result.pagination
        });
    } catch (error) {
        console.error("Get all user incidents error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const getIncidentById = async (req, res) => {
    try {
        const incident = await incidentService.getIncidentById({
            userId: req.user._id,
            incidentId: req.params.incidentId
        });

        return res.status(200).json({
            success: true,
            data: incident
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error("Get incident by ID error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const getMonitorIncidentSummary = async (req, res) => {
    try {
        const { from, to } = req.query;
        const summary = await incidentService.getMonitorIncidentSummary({
            userId: req.user._id,
            monitorId: req.params.id,
            from,
            to
        });

        return res.status(200).json({
            success: true,
            data: summary
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error("Get monitor incident summary error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

const getIncidentDiagnostic = async (req, res) => {
    try {
        const diagnostic = await incidentService.getIncidentDiagnostic({
            userId: req.user._id,
            incidentId: req.params.incidentId
        });

        return res.status(200).json({
            success: true,
            data: diagnostic
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error("Get incident diagnostic error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
};

module.exports = {
    getMonitorIncidents,
    getAllUserIncidents,
    getIncidentById,
    getIncidentDiagnostic,
    getMonitorIncidentSummary
};

