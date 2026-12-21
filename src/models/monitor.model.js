const mongoose = require("mongoose");

const MONITOR_STATUSES = ["UP", "DOWN", "DEGRADED", "NEEDS_ATTENTION", "PENDING"];
const ALLOWED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

const monitorSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "User ID is required"]
        },
        name: {
            type: String,
            required: [true, "Monitor name is required"],
            trim: true,
            minlength: [1, "Monitor name cannot be empty"],
            maxlength: [120, "Monitor name cannot exceed 120 characters"]
        },
        url: {
            type: String,
            required: [true, "Monitor URL is required"],
            trim: true
        },
        method: {
            type: String,
            uppercase: true,
            enum: {
                values: ALLOWED_METHODS,
                message: "Unsupported HTTP method"
            },
            default: "GET"
        },
        interval: {
            type: Number,
            default: 60,
            validate: {
                validator: (value) =>
                    Number.isInteger(value) && value >= 10 && value <= 86400,
                message: "Interval must be an integer between 10 and 86400 seconds"
            }
        },
        timeout: {
            type: Number,
            default: 10000,
            validate: {
                validator: (value) =>
                    Number.isInteger(value) && value >= 1000 && value <= 60000,
                message: "Timeout must be an integer between 1000 and 60000 ms"
            }
        },
        expectedStatusCodes: {
            type: [Number],
            default: [200],
            validate: {
                validator: (codes) =>
                    Array.isArray(codes) &&
                    codes.length > 0 &&
                    codes.every(
                        (code) => Number.isInteger(code) && code >= 100 && code <= 599
                    ),
                message:
                    "expectedStatusCodes must be a non-empty array of valid HTTP status codes (100-599)"
            }
        },
        isActive: {
            type: Boolean,
            default: true
        },
        currentStatus: {
            type: String,
            enum: {
                values: MONITOR_STATUSES,
                message: "Invalid monitor status"
            },
            default: "PENDING"
        },
        lastCheckedAt: {
            type: Date,
            default: null
        },
        lastResponseTime: {
            type: Number,
            default: null
        },
        currentFailureCode: {
            type: String,
            default: null
        },
        currentFailureCategory: {
            type: String,
            default: null
        },
        currentFailureMessage: {
            type: String,
            default: null
        },
        currentFailureSeverity: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
            default: null
        },
        currentFailureConfidence: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH"],
            default: null
        },
        consecutiveFailures: {
            type: Number,
            default: 0
        },
        nextCheckAt: {
            type: Date,
            default: null
        },
        retryStrategy: {
            type: String,
            enum: ["NORMAL", "BACKOFF", "MANUAL"],
            default: "NORMAL"
        },
        autoPauseEnabled: {
            type: Boolean,
            default: true
        },
        autoPauseThreshold: {
            type: Number,
            default: 6,
            min: 1,
            max: 100
        },
        autoHealingEnabled: {
            type: Boolean,
            default: false
        },
        autoHealingStatusCodes: {
            type: [Number],
            default: []
        },
        renderServiceId: {
            type: String,
            default: null,
            trim: true
        },
        integrationKeyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "IntegrationKey",
            default: null
        },
        renderResumeAuthorized: {
            type: Boolean,
            default: false
        },
        renderServiceStatus: {
            type: String,
            default: null
        },
        renderServiceVerifiedAt: {
            type: Date,
            default: null
        },
        autoHealingAttemptCount: {
            type: Number,
            default: 0,
            min: 0
        },
        lastAutoHealingAt: {
            type: Date,
            default: null
        },
        nextCountdownAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
        toJSON: {
            transform(_doc, ret) {
                delete ret.__v;
                return ret;
            }
        }
    }
);

monitorSchema.index({ userId: 1, isActive: 1 });
monitorSchema.index({ userId: 1, createdAt: -1 });

const Monitor = mongoose.model("Monitor", monitorSchema);

module.exports = {
    Monitor,
    MONITOR_STATUSES,
    ALLOWED_METHODS
};

