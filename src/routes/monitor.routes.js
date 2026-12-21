const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const monitorController = require("../controllers/monitor.controller");
const incidentController = require("../controllers/incident.controller");
const probeCheckController = require("../controllers/probeCheck.controller");
const analyticsController = require("../controllers/analytics.controller");

const router = express.Router();

router.use(authMiddleware);

// POST /api/monitors/detect-provider
router.post("/detect-provider", monitorController.detectProvider);

// POST /api/monitors/validate-render-service
router.post("/validate-render-service", monitorController.validateRenderService);

// POST /api/monitors/authorize-render-resume
router.post("/authorize-render-resume", monitorController.authorizeSetupResume);

// POST /api/monitors
router.post("/", monitorController.createMonitor);

// GET /api/monitors
router.get("/", monitorController.getMonitors);

// GET /api/monitors/:id
router.get("/:id", monitorController.getMonitorById);

// PATCH /api/monitors/:id
router.patch("/:id", monitorController.updateMonitor);

// DELETE /api/monitors/:id
router.delete("/:id", monitorController.deleteMonitor);

// GET /api/monitors/:id/diagnostics
router.get("/:id/diagnostics", monitorController.getMonitorDiagnostics);

// POST /api/monitors/:id/auto-healing/evaluate
router.post("/:id/auto-healing/evaluate", monitorController.evaluateAutoHealing);

// POST /api/monitors/:id/auto-healing/inspect
router.post("/:id/auto-healing/inspect", monitorController.inspectHealService);

// POST /api/monitors/:id/auto-healing/heal
router.post("/:id/auto-healing/heal", monitorController.triggerManualHeal);

// POST /api/monitors/:id/auto-healing/verify-ping
router.post("/:id/auto-healing/verify-ping", monitorController.verifyHealPing);

// POST /api/monitors/:id/auto-healing/authorize-resume
router.post("/:id/auto-healing/authorize-resume", monitorController.authorizeSetupResume);

// POST /api/monitors/:id/auto-healing/deployments/:deploymentId/decline
router.post(
    "/:id/auto-healing/deployments/:deploymentId/decline",
    monitorController.declineAutoHealingConfirmation
);

// GET /api/monitors/:id/probe-checks/latest
router.get("/:id/probe-checks/latest", probeCheckController.getLatestProbeCheck);

// GET /api/monitors/:id/probe-checks
router.get("/:id/probe-checks", probeCheckController.getMonitorProbeChecks);

// GET /api/monitors/:id/incidents/summary
router.get("/:id/incidents/summary", incidentController.getMonitorIncidentSummary);

// GET /api/monitors/:id/incidents
router.get("/:id/incidents", incidentController.getMonitorIncidents);

// Analytics endpoints
router.get("/:id/analytics/response-time", analyticsController.getResponseTime);
router.get("/:id/analytics/summary", analyticsController.getSummary);
router.get("/:id/analytics/latency-distribution", analyticsController.getLatencyDistribution);
router.get("/:id/analytics/availability", analyticsController.getAvailability);
router.get("/:id/analytics/incidents", analyticsController.getIncidents);

module.exports = router;

