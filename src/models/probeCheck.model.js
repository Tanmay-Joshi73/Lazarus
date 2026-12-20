const mongoose = require("mongoose");

const probeCheckSchema = new mongoose.Schema(
    {
        monitorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Monitor",
            required: [true, "Monitor ID is required"],
            index: true
        },
        status: {
            type: String,
            enum: {
                values: ["UP", "DOWN"],
                message: "Status must be UP or DOWN"
            },
            required: [true, "Probe status is required"]
        },
        responseTime: {
            type: Number,
            default: null
        },
        httpStatusCode: {
            type: Number,
            default: null
        },
        errorType: {
            type: String,
            default: null
        },
        errorMessage: {
            type: String,
            default: null
        },
        failureCategory: {
            type: String,
            default: null
        },
        failureCode: {
            type: String,
            default: null
        },
        failureMessage: {
            type: String,
            default: null
        },
        severity: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
            default: null
        },
        confidence: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH"],
            default: null
        },
        retryRecommended: {
            type: Boolean,
            default: true
        },
        checkedAt: {
            type: Date,
            required: [true, "Checked timestamp is required"],
            default: Date.now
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

probeCheckSchema.index({ monitorId: 1, checkedAt: -1 });
probeCheckSchema.index({ status: 1, checkedAt: -1 });

const rawTtlDays = process.env.PROBE_CHECK_TTL_DAYS;
const ttlDays = rawTtlDays !== undefined ? Number(rawTtlDays) : 30;
if (Number.isFinite(ttlDays) && ttlDays > 0) {
    probeCheckSchema.index(
        { checkedAt: 1 },
        { expireAfterSeconds: Math.round(ttlDays * 24 * 60 * 60) }
    );
}

const ProbeCheck = mongoose.model("ProbeCheck", probeCheckSchema);

module.exports = {
    ProbeCheck
};

