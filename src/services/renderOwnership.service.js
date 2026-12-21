const mongoose = require("mongoose");
const { IntegrationKey } = require("../models/integrationKey.model");
const { decryptSecret } = require("../utils/encryption.utils");
const { detectMonitorProvider } = require("../utils/providerDetector.utils");
const renderService = require("./render.service");
const { AppError } = require("../utils/errors");

const extractHostname = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== "string") return null;
    try {
        return new URL(rawUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    } catch {
        return null;
    }
};

const mapRenderErrorToReason = (error) => {
    if (error instanceof AppError) {
        if (error.statusCode === 401) return "RENDER_KEY_INVALID";
        if (error.statusCode === 403) return "RENDER_API_FORBIDDEN";
        if (error.code === "RENDER_RATE_LIMITED" || error.statusCode === 429) {
            return "RENDER_API_RATE_LIMITED";
        }
        return "RENDER_API_UNAVAILABLE";
    }
    return "RENDER_API_UNAVAILABLE";
};

/**
 * Validates whether the authenticated user owns a Render API key that has access
 * to the Render service matching the supplied monitor URL.
 */
const validateRenderServiceOwnership = async ({ userId, url, integrationId }) => {
    const detection = detectMonitorProvider(url);

    if (!detection.isRenderService) {
        return {
            provider: "UNKNOWN",
            hostname: detection.hostname,
            isRenderService: false,
            isAuthorized: false,
            autoHealingAvailable: false
        };
    }

    const filter = { userId, provider: "render", status: "VALID" };
    if (integrationId !== undefined && integrationId !== null && integrationId !== "") {
        if (!mongoose.Types.ObjectId.isValid(integrationId)) {
            return {
                provider: "RENDER",
                hostname: detection.hostname,
                isRenderService: true,
                isAuthorized: false,
                autoHealingAvailable: false,
                reason: "RENDER_KEY_NOT_CONNECTED"
            };
        }
        filter._id = integrationId;
    }

    const keyDoc = await IntegrationKey.findOne(filter)
        .sort({ updatedAt: -1 })
        .select("+encryptedKey +iv +authTag");

    if (!keyDoc) {
        return {
            provider: "RENDER",
            hostname: detection.hostname,
            isRenderService: true,
            isAuthorized: false,
            autoHealingAvailable: false,
            reason: "RENDER_KEY_NOT_CONNECTED"
        };
    }

    let apiKey;
    try {
        apiKey = decryptSecret({
            encryptedKey: keyDoc.encryptedKey,
            iv: keyDoc.iv,
            authTag: keyDoc.authTag
        });
    } catch {
        return {
            provider: "RENDER",
            hostname: detection.hostname,
            isRenderService: true,
            isAuthorized: false,
            autoHealingAvailable: false,
            reason: "RENDER_KEY_INVALID"
        };
    }

    let services;
    try {
        services = await renderService.listAllRenderServices(apiKey);
    } catch (error) {
        return {
            provider: "RENDER",
            hostname: detection.hostname,
            isRenderService: true,
            isAuthorized: false,
            autoHealingAvailable: false,
            reason: mapRenderErrorToReason(error)
        };
    }

    await IntegrationKey.updateOne({ _id: keyDoc._id }, { $set: { lastUsedAt: new Date() } });

    const matchedItem = services.find((item) => {
        const svc = item?.service || item;
        const svcUrl = svc?.serviceDetails?.url;
        const svcHost = extractHostname(svcUrl);
        return svcHost && svcHost === detection.hostname;
    });

    if (!matchedItem) {
        return {
            provider: "RENDER",
            hostname: detection.hostname,
            isRenderService: true,
            isAuthorized: false,
            autoHealingAvailable: false,
            reason: "SERVICE_NOT_ACCESSIBLE"
        };
    }

    const matchedService = matchedItem?.service || matchedItem;

    return {
        provider: "RENDER",
        hostname: detection.hostname,
        isRenderService: true,
        isAuthorized: true,
        autoHealingAvailable: true,
        renderServiceId: matchedService.id,
        serviceName: matchedService.name,
        isSuspended: matchedService.suspended === "suspended",
        serviceStatus: matchedService.suspended || "not_suspended",
        integrationKeyId: keyDoc._id.toString()
    };
};

module.exports = {
    validateRenderServiceOwnership
};

