const mongoose = require("mongoose");

let listenersAttached = false;
let transactionsSupported = false;

const detectTransactionSupport = async () => {
    try {
        const admin = mongoose.connection.db.admin();
        const hello = await admin.command({ hello: 1 });
        transactionsSupported = Boolean(hello.setName || hello.msg === "isdbgrid");
    } catch {
        transactionsSupported = false;
    }
    return transactionsSupported;
};

const supportsTransactions = () => transactionsSupported;

const attachConnectionListeners = () => {
    if (listenersAttached) return;
    listenersAttached = true;

    mongoose.connection.on("connected", () => {
        console.log("MongoDB connected successfully.");
    });

    mongoose.connection.on("error", (err) => {
        console.error("MongoDB connection error:", err.message);
    });

    mongoose.connection.on("disconnected", () => {
        console.warn("MongoDB disconnected.");
    });
};

const connectDatabase = async (uri = process.env.MONGODB_URI) => {
    if (!uri) {
        throw new Error("MONGODB_URI environment variable is not defined.");
    }

    attachConnectionListeners();

    if (mongoose.connection.readyState === 1) {
        await detectTransactionSupport();
        return mongoose.connection;
    }

    await mongoose.connect(uri);
    await detectTransactionSupport();
    return mongoose.connection;
};

const disconnectDatabase = async () => {
    if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
};

module.exports = {
    connectDatabase,
    disconnectDatabase,
    supportsTransactions
};

