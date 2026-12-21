const mongoose = require("mongoose");
const { IntegrationKey } = require("../models/integrationKey.model");
const { encryptSecret, decryptSecret } = require("../utils/encryption.utils");
const renderService = require("./render.service");
const { AppError } = require("../utils/errors");

/**
 * Projects an IntegrationKey document to a safe DTO exposing only the masked last4.
 * Never exposes encryptedKey, iv, or authTag.
 */
const formatSafeIntegration = (doc) => ({
    id: doc._id,
    label: doc.label,
    provider: doc.provider,
    last4: doc.last4,
    maskedKey: `••••${doc.last4}`,
    status: doc.status,
    ownerId: doc.ownerId || null,
    lastUsedAt: doc.lastUsedAt || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt
});

const verifyRawApiKey = async ({ provider = "render", apiKey }) => {
    if (provider !== "render") {
        throw new AppError("Unsupported integration provider", 400, "UNSUPPORTED_PROVIDER");
    }
    return renderService.verifyRenderApiKey(apiKey);
};

const addIntegrationKey = async ({ userId, label, provider = "render", apiKey }) => {
    const verification = await verifyRawApiKey({ provider, apiKey });
    if (!verification.valid) {
        throw new AppError(
            verification.message || "Invalid Render API key",
            400,
            "INVALID_API_KEY"
        );
    }

    const { encryptedKey, iv, authTag, last4 } = encryptSecret(apiKey);

    const created = await IntegrationKey.create({
        userId,
        label: label.trim(),
        provider,
        encryptedKey,
        iv,
        authTag,
        last4,
        status: "VALID",
        ownerId: verification.ownerId || null,
        lastUsedAt: new Date()
    });

    return formatSafeIntegration(created);
};

const getUserIntegrations = async ({ userId }) => {
    const docs = await IntegrationKey.find({ userId })
        .sort({ createdAt: -1 })
        .lean();

    return docs.map(formatSafeIntegration);
};

const verifyStoredIntegration = async ({ userId, integrationId }) => {
    if (!mongoose.Types.ObjectId.isValid(integrationId)) {
        throw new AppError("Invalid integration ID", 400, "INVALID_INTEGRATION_ID");
    }

    const doc = await IntegrationKey.findOne({ _id: integrationId, userId }).select(
        "+encryptedKey +iv +authTag"
    );

    if (!doc) {
        throw new AppError("Integration not found", 404, "INTEGRATION_NOT_FOUND");
    }

    const apiKey = decryptSecret({
        encryptedKey: doc.encryptedKey,
        iv: doc.iv,
        authTag: doc.authTag
    });

    const verification = await verifyRawApiKey({ provider: doc.provider, apiKey });

    doc.status = verification.valid ? "VALID" : "INVALID";
    if (verification.ownerId) {
        doc.ownerId = verification.ownerId;
    }
    doc.lastUsedAt = new Date();
    await doc.save();

    return {
        valid: verification.valid,
        status: doc.status,
        integration: formatSafeIntegration(doc)
    };
};

const updateIntegration = async ({ userId, integrationId, label, apiKey }) => {
    if (!mongoose.Types.ObjectId.isValid(integrationId)) {
        throw new AppError("Invalid integration ID", 400, "INVALID_INTEGRATION_ID");
    }

    const doc = await IntegrationKey.findOne({ _id: integrationId, userId });
    if (!doc) {
        throw new AppError("Integration not found", 404, "INTEGRATION_NOT_FOUND");
    }

    if (label !== undefined) {
        doc.label = label.trim();
    }

    if (apiKey !== undefined) {
        const verification = await verifyRawApiKey({ provider: doc.provider, apiKey });
        if (!verification.valid) {
            throw new AppError(
                verification.message || "Invalid Render API key",
                400,
                "INVALID_API_KEY"
            );
        }

        const { encryptedKey, iv, authTag, last4 } = encryptSecret(apiKey);
        doc.encryptedKey = encryptedKey;
        doc.iv = iv;
        doc.authTag = authTag;
        doc.last4 = last4;
        doc.status = "VALID";
        doc.ownerId = verification.ownerId || doc.ownerId;
        doc.lastUsedAt = new Date();
    }

    await doc.save();
    return formatSafeIntegration(doc);
};

const deleteIntegration = async ({ userId, integrationId }) => {
    if (!mongoose.Types.ObjectId.isValid(integrationId)) {
        throw new AppError("Invalid integration ID", 400, "INVALID_INTEGRATION_ID");
    }

    const deleted = await IntegrationKey.findOneAndDelete({ _id: integrationId, userId });
    if (!deleted) {
        throw new AppError("Integration not found", 404, "INTEGRATION_NOT_FOUND");
    }

    return formatSafeIntegration(deleted);
};

module.exports = {
    formatSafeIntegration,
    verifyRawApiKey,
    addIntegrationKey,
    getUserIntegrations,
    verifyStoredIntegration,
    updateIntegration,
    deleteIntegration
};

