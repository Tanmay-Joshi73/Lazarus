const mongoose = require("mongoose");

const ISSUE_CATEGORIES = [
    "DNS",
    "DOMAIN",
    "HOSTING",
    "SSL",
    "HTTP",
    "NETWORK",
    "APPLICATION"
];

const issueDefinitionSchema = new mongoose.Schema(
    {
        code: {
            type: String,
            required: true,
            unique: true,
            uppercase: true,
            trim: true
        },
        category: {
            type: String,
            required: true,
            enum: ISSUE_CATEGORIES,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            required: true,
            trim: true
        },
        defaultSeverity: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
            default: "HIGH"
        },
        autoStopEnabled: {
            type: Boolean,
            default: false
        },
        autoStopWindowMinutes: {
            type: Number,
            default: 15
        },
        minRepeatCountInWindow: {
            type: Number,
            default: 3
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

const IssueDefinition = mongoose.model("IssueDefinition", issueDefinitionSchema);

module.exports = {
    IssueDefinition,
    ISSUE_CATEGORIES
};

