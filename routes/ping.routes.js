const express = require("express");

const router = express.Router();

const {
    pingServer
} = require("../controllers/ping.controller");

// POST /api/ping
router.post("/Test", pingServer);

module.exports = router;