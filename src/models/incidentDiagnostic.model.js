const mongoose = require("mongoose");

const incidentDiagnosticSchema = new mongoose.Schema(
    {
        incidentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Incident",
            required: true,
            unique: true
        },
        monitorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Monitor",
            required: true,
            index: true
        },
        category: {
            type: String,
            required: true
        },
        code: {
            type: String,
            required: true
        },
        severity: {
            type: String,
            enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
            required: true
        },
        confidence: {
            type: Number,
            min: 0,
            max: 1,
            required: true
        },
        title: {
            type: String,
            required: true
        },
        description: {
            type: String,
            required: true
        },
        observedFacts: {
            type: [String],
            default: []
        },
        likelyDiagnosis: {
            type: String,
            required: true
        },
        unknowns: {
            type: [String],
            default: []
        },
        evidence: {
            type: [String],
            default: []
        },
        patterns: {
            type: [String],
            default: []
        },
        recommendations: {
            type: [String],
            default: []
        },
        similarPastIncidentsCount: {
            type: Number,
            default: 0
        },
        incidentStartedAt: {
            type: Date,
            required: true
        },
        detectedAt: {
            type: Date,
            required: true
        },
        lastAnalyzedAt: {
            type: Date,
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

incidentDiagnosticSchema.index({ monitorId: 1, detectedAt: -1 });

const IncidentDiagnostic = mongoose.model("IncidentDiagnostic", incidentDiagnosticSchema);

module.exports = { IncidentDiagnostic };

