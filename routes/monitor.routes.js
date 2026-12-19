const express = require("express");

const router = express.Router();

const {
    monitorUrlController
} = require("../controllers/monitor.controller");

// POST /api/monitor
router.post("/", monitorUrlController);

module.exports = router;