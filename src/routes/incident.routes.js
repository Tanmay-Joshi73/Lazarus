const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const incidentController = require("../controllers/incident.controller");

const router = express.Router();

router.use(authMiddleware);

// GET /api/incidents
router.get("/", incidentController.getAllUserIncidents);

// GET /api/incidents/:incidentId/diagnostic
router.get("/:incidentId/diagnostic", incidentController.getIncidentDiagnostic);

// GET /api/incidents/:incidentId
router.get("/:incidentId", incidentController.getIncidentById);

module.exports = router;

