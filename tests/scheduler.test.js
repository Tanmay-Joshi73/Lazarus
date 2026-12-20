const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_SCHEDULER_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-scheduler-test";

const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { ProbeCheck } = require("../src/models/probeCheck.model");
const probeService = require("../service/monitor.service");
const scheduler = require("../src/scheduler/monitor.scheduler");

const originalProbeUrl = probeService.probeUrl;

test.before(async () => {
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        ProbeCheck.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        ProbeCheck.deleteMany({})
    ]);
});

test.after(async () => {
    scheduler.stopScheduler();
    probeService.probeUrl = originalProbeUrl;
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("ProbeCheck collection has TTL index on checkedAt", async () => {
    const indexes = await ProbeCheck.collection.indexes();
    const ttlIndex = indexes.find(
        (idx) => idx.key && idx.key.checkedAt === 1 && typeof idx.expireAfterSeconds === "number"
    );
    assert.ok(ttlIndex, "Expected TTL index on ProbeCheck.checkedAt");
    assert.ok(ttlIndex.expireAfterSeconds > 0);
});

test("Scheduler schedules active monitors, executes probes on interval, and unschedules on pause/stop", async () => {
    const user = await User.create({
        name: "Scheduler User",
        email: "scheduler@example.com",
        password: "password123"
    });

    const activeMonitor = await Monitor.create({
        userId: user._id,
        name: "Active Monitor",
        url: "https://active.example.com/health",
        interval: 60,
        isActive: true
    });

    await Monitor.create({
        userId: user._id,
        name: "Paused Monitor",
        url: "https://paused.example.com/health",
        interval: 60,
        isActive: false
    });

    let probeCalls = 0;
    probeService.probeUrl = async () => {
        probeCalls++;
        return {
            success: true,
            status: 200,
            statusText: "OK",
            responseTime: 30,
            outcome: "success",
            redirects: 0,
            error: null
        };
    };

    const count = await scheduler.startScheduler();
    assert.equal(count, 1);
    assert.equal(scheduler.isSchedulerRunning(), true);
    assert.equal(scheduler.getScheduledCount(), 1);

    // Override interval to 50ms to verify recurring execution
    scheduler.scheduleMonitor(activeMonitor, { overrideIntervalMs: 50 });
    await new Promise((resolve) => setTimeout(resolve, 350));

    assert.ok(probeCalls >= 2, `Expected at least 2 probe calls, got ${probeCalls}`);
    const savedChecks = await ProbeCheck.countDocuments({ monitorId: activeMonitor._id });
    assert.ok(savedChecks >= 2);

    // Pausing monitor unschedules it
    activeMonitor.isActive = false;
    scheduler.rescheduleMonitor(activeMonitor);
    assert.equal(scheduler.getScheduledCount(), 0);

    // Stopping scheduler cleans up state
    scheduler.stopScheduler();
    assert.equal(scheduler.isSchedulerRunning(), false);
    assert.equal(scheduler.getScheduledCount(), 0);
});

