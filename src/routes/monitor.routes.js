const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const monitorController = require("../controllers/monitor.controller");
const incidentController = require("../controllers/incident.controller");
const probeCheckController = require("../controllers/probeCheck.controller");

const router = express.Router();

router.use(authMiddleware);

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

// GET /api/monitors/:id/probe-checks/latest
router.get("/:id/probe-checks/latest", probeCheckController.getLatestProbeCheck);

// GET /api/monitors/:id/probe-checks
router.get("/:id/probe-checks", probeCheckController.getMonitorProbeChecks);

// GET /api/monitors/:id/incidents/summary
router.get("/:id/incidents/summary", incidentController.getMonitorIncidentSummary);

// GET /api/monitors/:id/incidents
router.get("/:id/incidents", incidentController.getMonitorIncidents);

module.exports = router;

