const mongoose = require("mongoose");

const INTEGRATION_PROVIDERS = ["render"];
const INTEGRATION_KEY_STATUSES = ["UNCHECKED", "VALID", "INVALID"];

const stripSensitiveFields = (_doc, ret) => {
    delete ret.encryptedKey;
    delete ret.iv;
    delete ret.authTag;
    delete ret.__v;
    return ret;
};

const integrationKeySchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "User ID is required"]
        },
        label: {
            type: String,
            required: [true, "Integration label is required"],
            trim: true,
            minlength: [1, "Integration label cannot be empty"],
            maxlength: [100, "Integration label cannot exceed 100 characters"]
        },
        provider: {
            type: String,
            required: [true, "Integration provider is required"],
            lowercase: true,
            trim: true,
            enum: {
                values: INTEGRATION_PROVIDERS,
                message: "Unsupported integration provider"
            },
            default: "render"
        },
        encryptedKey: {
            type: String,
            required: [true, "Encrypted API key is required"],
            select: false
        },
        iv: {
            type: String,
            required: [true, "Encryption IV is required"],
            select: false
        },
        authTag: {
            type: String,
            required: [true, "Encryption auth tag is required"],
            select: false
        },
        last4: {
            type: String,
            required: [true, "Last four characters of the API key are required"],
            trim: true,
            minlength: [4, "last4 must be exactly 4 characters"],
            maxlength: [4, "last4 must be exactly 4 characters"]
        },
        status: {
            type: String,
            required: [true, "Integration key status is required"],
            uppercase: true,
            enum: {
                values: INTEGRATION_KEY_STATUSES,
                message: "Invalid integration key status"
            },
            default: "UNCHECKED"
        },
        ownerId: {
            type: String,
            trim: true,
            default: null
        },
        lastUsedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true,
        toJSON: { transform: stripSensitiveFields },
        toObject: { transform: stripSensitiveFields }
    }
);

integrationKeySchema.index({ userId: 1 });
integrationKeySchema.index({ userId: 1, provider: 1 });

const IntegrationKey = mongoose.model("IntegrationKey", integrationKeySchema);

module.exports = {
    IntegrationKey,
    INTEGRATION_PROVIDERS,
    INTEGRATION_KEY_STATUSES
};

