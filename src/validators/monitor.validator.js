const { z } = require("zod");
const { ALLOWED_METHODS } = require("../models/monitor.model");
const { validateRequestUrl } = require("../../utls/request.validator");

const methodEnum = z.enum(ALLOWED_METHODS);

const ALLOWED_AUTOHEALING_CODES = [401, 404, 406, 410, 429, 500, 503];

const createMonitorSchema = z.object({
    name: z
        .string({ required_error: "Monitor name is required" })
        .trim()
        .min(1, "Monitor name cannot be empty")
        .max(120, "Monitor name cannot exceed 120 characters"),
    url: z
        .string({ required_error: "Monitor URL is required" })
        .trim()
        .min(1, "Monitor URL is required"),
    method: z
        .preprocess(
            (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
            methodEnum
        )
        .optional()
        .default("GET"),
    interval: z
        .number({ invalid_type_error: "Interval must be a number" })
        .int("Interval must be an integer")
        .min(10, "Interval must be at least 10 seconds")
        .max(86400, "Interval cannot exceed 86400 seconds")
        .optional()
        .default(60),
    timeout: z
        .number({ invalid_type_error: "Timeout must be a number" })
        .int("Timeout must be an integer")
        .min(1000, "Timeout must be at least 1000 ms")
        .max(60000, "Timeout cannot exceed 60000 ms")
        .optional()
        .default(10000),
    expectedStatusCodes: z
        .array(
            z
                .number({ invalid_type_error: "Status code must be a number" })
                .int("Status code must be an integer")
                .min(100, "Status code must be between 100 and 599")
                .max(599, "Status code must be between 100 and 599")
        )
        .min(1, "At least one expected status code is required")
        .optional()
        .default([200]),
    isActive: z.boolean().optional().default(true),
    autoPauseEnabled: z.boolean().optional().default(true),
    autoPauseThreshold: z
        .number({ invalid_type_error: "autoPauseThreshold must be a number" })
        .int("autoPauseThreshold must be an integer")
        .min(1, "autoPauseThreshold must be at least 1")
        .max(100, "autoPauseThreshold cannot exceed 100")
        .optional()
        .default(6),
    autoHealingEnabled: z.boolean().optional().default(false),
    autoHealingStatusCodes: z
        .array(z.number().int().min(100).max(599))
        .optional()
        .default([])
        .refine((codes) => {
            if (codes.length === 0) return true;
            // Reject unsupported status codes
            return codes.every((code) => ALLOWED_AUTOHEALING_CODES.includes(code));
        })
        .refine((codes) => {
            if (codes.length === 0) return true;
            // Reject string status codes (already handled by z.number, but safety check)
            return codes.every((code) => typeof code === "number");
        })
        .refine((codes) => {
            if (codes.length === 0) return true;
            // Remove duplicates
            return new Set(codes).size === codes.length;
        }),
    renderServiceId: z.string().trim().optional(),
    integrationKeyId: z.string().trim().optional()
});

const updateMonitorSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Monitor name cannot be empty")
            .max(120, "Monitor name cannot exceed 120 characters")
            .optional(),
        url: z.string().trim().min(1, "Monitor URL cannot be empty").optional(),
        method: z
            .preprocess(
                (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
                methodEnum
            )
            .optional(),
        interval: z
            .number({ invalid_type_error: "Interval must be a number" })
            .int("Interval must be an integer")
            .min(10, "Interval must be at least 10 seconds")
            .max(86400, "Interval cannot exceed 86400 seconds")
            .optional(),
        timeout: z
            .number({ invalid_type_error: "Timeout must be a number" })
            .int("Timeout must be an integer")
            .min(1000, "Timeout must be at least 1000 ms")
            .max(60000, "Timeout cannot exceed 60000 ms")
            .optional(),
        expectedStatusCodes: z
            .array(
                z
                    .number({ invalid_type_error: "Status code must be a number" })
                    .int("Status code must be an integer")
                    .min(100, "Status code must be between 100 and 599")
                    .max(599, "Status code must be between 100 and 599")
            )
            .min(1, "At least one expected status code is required")
            .optional(),
        isActive: z.boolean().optional(),
        autoPauseEnabled: z.boolean().optional(),
        autoPauseThreshold: z
            .number({ invalid_type_error: "autoPauseThreshold must be a number" })
            .int("autoPauseThreshold must be an integer")
            .min(1, "autoPauseThreshold must be at least 1")
            .max(100, "autoPauseThreshold cannot exceed 100")
            .optional(),
        autoHealingEnabled: z.boolean().optional(),
        autoHealingStatusCodes: z
            .array(z.number().int().min(100).max(599))
            .optional(),
        renderServiceId: z.string().trim().optional(),
        integrationKeyId: z.string().trim().optional()
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: "At least one updatable field must be provided"
    });

const validateAndNormalizeUrl = (rawUrl) => {
    const parsedUrl = validateRequestUrl(rawUrl);
    return parsedUrl.href;
};

const detectProviderSchema = z.object({
    url: z
        .string({ required_error: "Monitor URL is required" })
        .trim()
        .min(1, "Monitor URL is required"),
    integrationId: z.string().trim().optional()
});

module.exports = {
    createMonitorSchema,
    updateMonitorSchema,
    detectProviderSchema,
    validateAndNormalizeUrl
};

