const { z } = require("zod");
const { INTEGRATION_PROVIDERS } = require("../models/integrationKey.model");

const addIntegrationSchema = z.object({
    label: z
        .string({ required_error: "Integration label is required" })
        .trim()
        .min(1, "Integration label cannot be empty")
        .max(100, "Integration label cannot exceed 100 characters"),
    provider: z
        .preprocess(
            (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
            z.enum(INTEGRATION_PROVIDERS)
        )
        .optional()
        .default("render"),
    apiKey: z
        .string({ required_error: "API key is required" })
        .trim()
        .min(8, "API key is too short")
        .max(512, "API key exceeds maximum length")
});

const verifyKeySchema = z.object({
    provider: z
        .preprocess(
            (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
            z.enum(INTEGRATION_PROVIDERS)
        )
        .optional()
        .default("render"),
    apiKey: z
        .string({ required_error: "API key is required" })
        .trim()
        .min(8, "API key is too short")
        .max(512, "API key exceeds maximum length")
});

const updateIntegrationSchema = z
    .object({
        label: z
            .string()
            .trim()
            .min(1, "Integration label cannot be empty")
            .max(100, "Integration label cannot exceed 100 characters")
            .optional(),
        apiKey: z
            .string()
            .trim()
            .min(8, "API key is too short")
            .max(512, "API key exceeds maximum length")
            .optional()
    })
    .refine((data) => data.label !== undefined || data.apiKey !== undefined, {
        message: "Provide at least 'label' or 'apiKey' to update"
    });

module.exports = {
    addIntegrationSchema,
    verifyKeySchema,
    updateIntegrationSchema
};

