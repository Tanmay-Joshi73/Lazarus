const {
    addIntegrationSchema,
    verifyKeySchema,
    updateIntegrationSchema
} = require("../validators/integration.validator");
const integrationService = require("../services/integration.service");
const { AppError } = require("../utils/errors");

const handleError = (res, error, context) => {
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

    console.error(`${context} error:`, error.message);
    return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Internal server error"
    });
};

const addIntegration = async (req, res) => {
    try {
        const parsed = addIntegrationSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const integration = await integrationService.addIntegrationKey({
            userId: req.user._id,
            ...parsed.data
        });

        return res.status(201).json({
            success: true,
            message: "Integration key verified, encrypted, and saved",
            data: integration
        });
    } catch (error) {
        return handleError(res, error, "Add integration");
    }
};

const getIntegrations = async (req, res) => {
    try {
        const integrations = await integrationService.getUserIntegrations({
            userId: req.user._id
        });

        return res.status(200).json({
            success: true,
            data: integrations
        });
    } catch (error) {
        return handleError(res, error, "Get integrations");
    }
};

const verifyRawKey = async (req, res) => {
    try {
        const parsed = verifyKeySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const result = await integrationService.verifyRawApiKey(parsed.data);

        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        return handleError(res, error, "Verify integration key");
    }
};

const verifyStoredKey = async (req, res) => {
    try {
        const result = await integrationService.verifyStoredIntegration({
            userId: req.user._id,
            integrationId: req.params.id
        });

        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        return handleError(res, error, "Verify stored integration");
    }
};

const updateIntegration = async (req, res) => {
    try {
        const parsed = updateIntegrationSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                code: "VALIDATION_ERROR",
                message: parsed.error.issues?.[0]?.message || "Validation failed",
                errors: parsed.error.issues
            });
        }

        const integration = await integrationService.updateIntegration({
            userId: req.user._id,
            integrationId: req.params.id,
            ...parsed.data
        });

        return res.status(200).json({
            success: true,
            message: "Integration updated successfully",
            data: integration
        });
    } catch (error) {
        return handleError(res, error, "Update integration");
    }
};

const deleteIntegration = async (req, res) => {
    try {
        await integrationService.deleteIntegration({
            userId: req.user._id,
            integrationId: req.params.id
        });

        return res.status(200).json({
            success: true,
            message: "Integration deleted successfully"
        });
    } catch (error) {
        return handleError(res, error, "Delete integration");
    }
};

module.exports = {
    addIntegration,
    getIntegrations,
    verifyRawKey,
    verifyStoredKey,
    updateIntegration,
    deleteIntegration
};

