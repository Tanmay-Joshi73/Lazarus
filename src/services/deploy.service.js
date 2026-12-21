const mongoose = require("mongoose");
const { IntegrationKey } = require("../models/integrationKey.model");
const { decryptSecret } = require("../utils/encryption.utils");
const renderService = require("./render.service");
const { AppError } = require("../utils/errors");

const getDecryptedRenderKey = async ({ userId, integrationId }) => {
    const filter = { userId, provider: "render" };

    if (integrationId) {
        if (!mongoose.Types.ObjectId.isValid(integrationId)) {
            throw new AppError("Invalid integration ID", 400, "INVALID_INTEGRATION_ID");
        }
        filter._id = integrationId;
    } else {
        filter.status = { $in: ["VALID", "UNCHECKED"] };
    }

    const doc = await IntegrationKey.findOne(filter)
        .sort({ status: -1, updatedAt: -1 })
        .select("+encryptedKey +iv +authTag");

    if (!doc) {
        throw new AppError(
            "No valid Render API key found. Add a Render API key in Integrations first.",
            400,
            "RENDER_KEY_MISSING"
        );
    }

    const apiKey = decryptSecret({
        encryptedKey: doc.encryptedKey,
        iv: doc.iv,
        authTag: doc.authTag
    });

    await IntegrationKey.updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date() } });
    return apiKey;
};

const listUserServices = async ({ userId, integrationId, limit = 50, cursor }) => {
    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    const raw = await renderService.listRenderServices(apiKey, { limit, cursor });

    return raw.map((item) => {
        const svc = item?.service || item;
        return {
            id: svc.id,
            name: svc.name,
            slug: svc.slug || null,
            type: svc.type || null,
            url: svc.serviceDetails?.url || null,
            suspended: svc.suspended || null,
            updatedAt: svc.updatedAt || null,
            cursor: item?.cursor || null
        };
    });
};

const listServiceDeploys = async ({ userId, serviceId, integrationId, filters = {} }) => {
    if (!serviceId || typeof serviceId !== "string") {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    const raw = await renderService.listRenderDeploys(apiKey, serviceId, filters);

    return raw.map((item) => {
        const deploy = item?.deploy || item;
        return {
            ...deploy,
            cursor: item?.cursor || null
        };
    });
};

const triggerServiceDeploy = async ({ userId, serviceId, integrationId, options = {} }) => {
    if (!serviceId || typeof serviceId !== "string") {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    return renderService.triggerRenderDeploy(apiKey, serviceId, options);
};

const getServiceDeploy = async ({ userId, serviceId, deployId, integrationId }) => {
    if (!serviceId || !deployId) {
        throw new AppError("Service ID and Deploy ID are required", 400, "INVALID_PARAMS");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    return renderService.retrieveRenderDeploy(apiKey, serviceId, deployId);
};

const retrieveUserService = async ({ userId, serviceId, integrationId }) => {
    if (!serviceId) {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    const svc = await renderService.retrieveRenderService(apiKey, serviceId);
    return {
        id: svc.id,
        name: svc.name,
        slug: svc.slug || null,
        type: svc.type || null,
        url: svc.serviceDetails?.url || null,
        dashboardUrl: svc.dashboardUrl || null,
        branch: svc.branch || null,
        suspended: svc.suspended || null,
        suspenders: svc.suspenders || [],
        updatedAt: svc.updatedAt || null
    };
};

const suspendUserService = async ({ userId, serviceId, integrationId }) => {
    if (!serviceId) {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    await renderService.suspendRenderService(apiKey, serviceId);
    return { serviceId, suspended: "suspended" };
};

const resumeUserService = async ({ userId, serviceId, integrationId }) => {
    if (!serviceId) {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    await renderService.resumeRenderService(apiKey, serviceId);
    return { serviceId, suspended: "not_suspended" };
};

const cancelServiceDeploy = async ({ userId, serviceId, deployId, integrationId }) => {
    if (!serviceId) {
        throw new AppError("Service ID is required", 400, "INVALID_SERVICE_ID");
    }
    if (!deployId) {
        throw new AppError("Deploy ID is required", 400, "INVALID_DEPLOY_ID");
    }

    const apiKey = await getDecryptedRenderKey({ userId, integrationId });
    return renderService.cancelRenderDeploy(apiKey, serviceId, deployId);
};

module.exports = {
    getDecryptedRenderKey,
    listUserServices,
    retrieveUserService,
    suspendUserService,
    resumeUserService,
    listServiceDeploys,
    triggerServiceDeploy,
    getServiceDeploy,
    cancelServiceDeploy
};

