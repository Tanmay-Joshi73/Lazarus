const mongoose = require("mongoose");

const INCIDENT_STATUSES = ["OPEN", "RESOLVED"];

const incidentSchema = new mongoose.Schema(
    {
        monitorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Monitor",
            required: [true, "Monitor ID is required"]
        },
        status: {
            type: String,
            enum: {
                values: INCIDENT_STATUSES,
                message: "Invalid incident status"
            },
            default: "OPEN"
        },
        cause: {
            type: String,
            required: [true, "Incident cause is required"],
            trim: true
        },
        failureCategory: {
            type: String,
            default: null
        },
        failureCode: {
            type: String,
            default: null
        },
        httpStatusCode: {
            type: Number,
            default: null
        },
        startedAt: {
            type: Date,
            required: [true, "Incident start time is required"],
            default: Date.now
        },
        resolvedAt: {
            type: Date,
            default: null
        },
        duration: {
            type: Number,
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

incidentSchema.index({ monitorId: 1, startedAt: -1 });
incidentSchema.index(
    { monitorId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "OPEN" }
    }
);

const Incident = mongoose.model("Incident", incidentSchema);

module.exports = {
    Incident,
    INCIDENT_STATUSES
};

