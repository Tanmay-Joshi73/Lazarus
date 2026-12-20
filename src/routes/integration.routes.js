const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const integrationController = require("../controllers/integration.controller");

const router = express.Router();

router.use(authMiddleware);

// POST /api/integrations/verify (validate raw key against provider before saving)
router.post("/verify", integrationController.verifyRawKey);

// POST /api/integrations (verify, encrypt, and save key)
router.post("/", integrationController.addIntegration);

// GET /api/integrations (list masked integrations for authenticated user)
router.get("/", integrationController.getIntegrations);

// POST /api/integrations/:id/verify (re-verify stored encrypted key)
router.post("/:id/verify", integrationController.verifyStoredKey);

// PATCH /api/integrations/:id (update label and/or rotate API key)
router.patch("/:id", integrationController.updateIntegration);

// DELETE /api/integrations/:id
router.delete("/:id", integrationController.deleteIntegration);

module.exports = router;

