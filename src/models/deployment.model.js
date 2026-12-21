const mongoose = require("mongoose");

const DEPLOYMENT_PROVIDERS = ["RENDER"];
const DEPLOYMENT_TYPES = ["AUTO_HEALING", "MANUAL"];
const DEPLOYMENT_STATUSES = [
    "PENDING",
    "RESUMING",
    "DEPLOYING",
    "VERIFYING",
    "COMPLETED",
    "FAILED",
    "CANCELLED"
];
const DEPLOYMENT_RESULTS = ["PENDING", "SUCCESS", "FAILED", "CANCELLED"];
const RESUME_STATUSES = [
    "NOT_REQUIRED",
    "WAITING_CONFIRMATION",
    "RESUMING",
    "ACTIVE",
    "FAILED"
];

const deploymentSchema = new mongoose.Schema(
    {
        monitorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Monitor",
            required: [true, "Monitor ID is required"]
        },
        incidentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Incident",
            default: null
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "User ID is required"]
        },
        provider: {
            type: String,
            enum: {
                values: DEPLOYMENT_PROVIDERS,
                message: "Invalid deployment provider"
            },
            default: "RENDER",
            required: [true, "Deployment provider is required"]
        },
        renderServiceId: {
            type: String,
            required: [true, "Render service ID is required"],
            trim: true
        },
        renderDeploymentId: {
            type: String,
            default: null,
            trim: true
        },
        deploymentType: {
            type: String,
            enum: {
                values: DEPLOYMENT_TYPES,
                message: "Invalid deployment type"
            },
            required: [true, "Deployment type is required"]
        },
        triggerStatusCode: {
            type: Number,
            default: null,
            validate: {
                validator: (value) =>
                    value === null ||
                    value === undefined ||
                    (Number.isInteger(value) && value >= 100 && value <= 599),
                message: "triggerStatusCode must be an integer between 100 and 599"
            }
        },
        serviceStatusBefore: {
            type: String,
            default: null,
            trim: true
        },
        serviceStatusAfter: {
            type: String,
            default: null,
            trim: true
        },
        resumeRequired: {
            type: Boolean,
            default: false
        },
        resumeStatus: {
            type: String,
            enum: {
                values: RESUME_STATUSES,
                message: "Invalid resume status"
            },
            default: "NOT_REQUIRED"
        },
        status: {
            type: String,
            enum: {
                values: DEPLOYMENT_STATUSES,
                message: "Invalid deployment status"
            },
            default: "PENDING"
        },
        attemptNumber: {
            type: Number,
            default: 1,
            validate: {
                validator: (value) => Number.isInteger(value) && value >= 1,
                message: "attemptNumber must be an integer greater than or equal to 1"
            }
        },
        startedAt: {
            type: Date,
            default: Date.now
        },
        completedAt: {
            type: Date,
            default: null
        },
        result: {
            type: String,
            enum: {
                values: DEPLOYMENT_RESULTS,
                message: "Invalid deployment result"
            },
            default: "PENDING"
        },
        failureReason: {
            type: String,
            default: null,
            trim: true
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

deploymentSchema.index({ monitorId: 1, createdAt: -1 });
deploymentSchema.index({ incidentId: 1 });
deploymentSchema.index({ userId: 1, createdAt: -1 });
deploymentSchema.index({ renderDeploymentId: 1 });
deploymentSchema.index({ monitorId: 1, deploymentType: 1, createdAt: -1 });

const Deployment = mongoose.model("Deployment", deploymentSchema);

module.exports = {
    Deployment,
    DEPLOYMENT_PROVIDERS,
    DEPLOYMENT_TYPES,
    DEPLOYMENT_STATUSES,
    DEPLOYMENT_RESULTS,
    RESUME_STATUSES
};

