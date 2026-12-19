require("dotenv").config();

const express = require("express");
const cors = require("cors");

const pingRoutes = require("./routes/ping.routes");
const monitorRoutes = require("./routes/monitor.routes");

const app = express();

const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Health endpoint
app.get("/", (req, res) => {

    res.status(200).json({
        application: "Lazarus",
        message: "Monitoring server is running",
        status: "UP"
    });
});

// Ping routes
app.use("/api/ping", pingRoutes);

// Monitor routes
app.use("/api/monitor", monitorRoutes);

// Start server
app.listen(PORT, () => {
    console.log(`
    ==================================
       LAZARUS MONITORING SERVER
    ==================================

       Server: http://localhost:${PORT}
       Status: Running

    ==================================
    `);
});