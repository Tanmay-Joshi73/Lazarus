const analyticsService = require("../services/analytics.service");
const { AppError } = require("../utils/errors");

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

const getResponseTime = async (req, res) => {
    try {
        const data = await analyticsService.getResponseTimeAnalytics({
            userId: req.user._id,
            monitorId: req.params.id,
            range: req.query.range,
            from: req.query.from,
            to: req.query.to
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return handleError(res, error, "Response time analytics");
    }
};

const getSummary = async (req, res) => {
    try {
        const data = await analyticsService.getSummaryAnalytics({
            userId: req.user._id,
            monitorId: req.params.id,
            range: req.query.range,
            from: req.query.from,
            to: req.query.to
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return handleError(res, error, "Summary analytics");
    }
};

const getLatencyDistribution = async (req, res) => {
    try {
        const data = await analyticsService.getLatencyDistribution({
            userId: req.user._id,
            monitorId: req.params.id,
            range: req.query.range,
            from: req.query.from,
            to: req.query.to
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return handleError(res, error, "Latency distribution");
    }
};

const getAvailability = async (req, res) => {
    try {
        const data = await analyticsService.getAvailabilityTimeline({
            userId: req.user._id,
            monitorId: req.params.id,
            range: req.query.range,
            from: req.query.from,
            to: req.query.to,
            limit: req.query.limit
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return handleError(res, error, "Availability timeline");
    }
};

const getIncidents = async (req, res) => {
    try {
        const data = await analyticsService.getIncidentAnalytics({
            userId: req.user._id,
            monitorId: req.params.id,
            range: req.query.range,
            from: req.query.from,
            to: req.query.to
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return handleError(res, error, "Incident analytics");
    }
};

module.exports = {
    getResponseTime,
    getSummary,
    getLatencyDistribution,
    getAvailability,
    getIncidents
};

