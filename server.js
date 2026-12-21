require("dotenv").config();

const app = require("./src/app");
const { connectDatabase, disconnectDatabase } = require("./src/config/database");
const { startScheduler, stopScheduler } = require("./src/scheduler/monitor.scheduler");
const { seedIssueDefinitions } = require("./src/services/issueDefinition.service");

const PORT = process.env.PORT || 5001;

const startServer = async () => {
    try {
        await connectDatabase();
        await seedIssueDefinitions();

        const server = app.listen(PORT, '0.0.0.0', () => {
            console.log(`
    ==================================
       LAZARUS MONITORING SERVER
    ==================================

       Server: http://localhost:${PORT}
       Status: Running

    ==================================
            `);
        });

        await startScheduler();

        const shutdown = async (signal) => {
            console.log(`\nReceived ${signal}. Shutting down gracefully...`);
            stopScheduler();
            server.close(async () => {
                await disconnectDatabase();
                process.exit(0);
            });
        };

        process.on("SIGINT", () => shutdown("SIGINT"));
        process.on("SIGTERM", () => shutdown("SIGTERM"));
    } catch (error) {
        console.error("Failed to start server:", error.message);
        process.exit(1);
    }
};

startServer();
