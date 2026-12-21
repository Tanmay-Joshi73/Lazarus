const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const deployController = require("../controllers/deploy.controller");

const router = express.Router();

router.use(authMiddleware);

// GET /api/deploys/services
router.get("/services", deployController.listServices);

// GET /api/deploys/services/:serviceId/info
router.get("/services/:serviceId/info", deployController.retrieveService);

// POST /api/deploys/services/:serviceId/suspend
router.post("/services/:serviceId/suspend", deployController.suspendService);

// POST /api/deploys/services/:serviceId/resume
router.post("/services/:serviceId/resume", deployController.resumeService);

// GET /api/deploys/services/:serviceId
router.get("/services/:serviceId", deployController.listDeploys);

// POST /api/deploys/services/:serviceId
router.post("/services/:serviceId", deployController.triggerDeploy);

// GET /api/deploys/services/:serviceId/:deployId
router.get("/services/:serviceId/:deployId", deployController.retrieveDeploy);

// POST /api/deploys/services/:serviceId/:deployId/cancel
router.post("/services/:serviceId/:deployId/cancel", deployController.cancelDeploy);

module.exports = router;

