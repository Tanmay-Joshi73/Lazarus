require("dotenv").config();

const app = require("./src/app");
const { connectDatabase, disconnectDatabase } = require("./src/config/database");

const PORT = process.env.PORT || 5000;

const startServer = async () => {
    try {
        await connectDatabase();

        const server = app.listen(PORT, () => {
            console.log(`
    ==================================
       LAZARUS MONITORING SERVER
    ==================================

       Server: http://localhost:${PORT}
       Status: Running

    ==================================
            `);
        });

        const shutdown = async (signal) => {
            console.log(`\nReceived ${signal}. Shutting down gracefully...`);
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
