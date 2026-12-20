const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const { listIssueDefinitions } = require("../services/issueDefinition.service");

const router = express.Router();

router.use(authMiddleware);

// GET /api/issues
router.get("/", async (_req, res) => {
    try {
        const issues = await listIssueDefinitions();
        return res.status(200).json({
            success: true,
            data: issues
        });
    } catch (error) {
        console.error("List issues error:", error);
        return res.status(500).json({
            success: false,
            code: "INTERNAL_ERROR",
            message: "Internal server error"
        });
    }
});

module.exports = router;

