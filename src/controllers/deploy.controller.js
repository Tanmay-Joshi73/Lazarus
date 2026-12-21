const deployService = require("../services/deploy.service");
const { AppError } = require("../utils/errors");

const handleError = (res, error, context) => {
    if (error instanceof AppError) {
        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    console.error(`${context} error:`, error.message);
    return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Internal server error"
    });
};

const listServices = async (req, res) => {
    try {
        const services = await deployService.listUserServices({
            userId: req.user._id,
            integrationId: req.query.integrationId,
            limit: req.query.limit ? Number(req.query.limit) : 50,
            cursor: req.query.cursor
        });

        return res.status(200).json({
            success: true,
            data: services
        });
    } catch (error) {
        return handleError(res, error, "List Render services");
    }
};

const listDeploys = async (req, res) => {
    try {
        const {
            integrationId,
            status,
            createdBefore,
            createdAfter,
            updatedBefore,
            updatedAfter,
            finishedBefore,
            finishedAfter,
            cursor,
            limit
        } = req.query;

        const deploys = await deployService.listServiceDeploys({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            integrationId,
            filters: {
                status,
                createdBefore,
                createdAfter,
                updatedBefore,
                updatedAfter,
                finishedBefore,
                finishedAfter,
                cursor,
                limit: limit ? Math.min(100, Math.max(1, Number(limit) || 20)) : 20
            }
        });

        return res.status(200).json({
            success: true,
            data: deploys
        });
    } catch (error) {
        return handleError(res, error, "List Render deploys");
    }
};

const triggerDeploy = async (req, res) => {
    try {
        const { buildId, clearCache, commitId, imageUrl, deployMode } = req.body || {};
        const deploy = await deployService.triggerServiceDeploy({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            integrationId: req.query.integrationId,
            options: { buildId, clearCache, commitId, imageUrl, deployMode }
        });

        return res.status(201).json({
            success: true,
            message: "Deploy triggered successfully",
            data: deploy
        });
    } catch (error) {
        return handleError(res, error, "Trigger Render deploy");
    }
};

const retrieveDeploy = async (req, res) => {
    try {
        const deploy = await deployService.getServiceDeploy({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            deployId: req.params.deployId,
            integrationId: req.query.integrationId
        });

        return res.status(200).json({
            success: true,
            data: deploy
        });
    } catch (error) {
        return handleError(res, error, "Retrieve Render deploy");
    }
};

const retrieveService = async (req, res) => {
    try {
        const service = await deployService.retrieveUserService({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            integrationId: req.query.integrationId
        });

        return res.status(200).json({
            success: true,
            data: service
        });
    } catch (error) {
        return handleError(res, error, "Retrieve Render service");
    }
};

const suspendService = async (req, res) => {
    try {
        const result = await deployService.suspendUserService({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            integrationId: req.query.integrationId
        });

        return res.status(200).json({
            success: true,
            message: "Service suspended successfully",
            data: result
        });
    } catch (error) {
        return handleError(res, error, "Suspend Render service");
    }
};

const resumeService = async (req, res) => {
    try {
        const result = await deployService.resumeUserService({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            integrationId: req.query.integrationId
        });

        return res.status(200).json({
            success: true,
            message: "Service resumed successfully",
            data: result
        });
    } catch (error) {
        return handleError(res, error, "Resume Render service");
    }
};

const cancelDeploy = async (req, res) => {
    try {
        const deploy = await deployService.cancelServiceDeploy({
            userId: req.user._id,
            serviceId: req.params.serviceId,
            deployId: req.params.deployId,
            integrationId: req.query.integrationId
        });

        return res.status(200).json({
            success: true,
            message: "Deploy canceled successfully",
            data: deploy
        });
    } catch (error) {
        return handleError(res, error, "Cancel Render deploy");
    }
};

module.exports = {
    listServices,
    retrieveService,
    suspendService,
    resumeService,
    listDeploys,
    triggerDeploy,
    retrieveDeploy,
    cancelDeploy
};

