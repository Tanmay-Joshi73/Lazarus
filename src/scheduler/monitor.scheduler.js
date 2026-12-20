const { Monitor } = require("../models/monitor.model");

const scheduledJobs = new Map();
const runningProbes = new Set();
let schedulerActive = false;

const getMonitorIdKey = (monitorOrId) => {
    if (!monitorOrId) return null;
    if (typeof monitorOrId === "string") return monitorOrId;
    if (monitorOrId._id) return monitorOrId._id.toString();
    if (monitorOrId.id) return monitorOrId.id.toString();
    return monitorOrId.toString();
};

/**
 * Executes a single scheduled probe for an active monitor.
 * Uses an in-flight set to prevent overlapping probes when a check exceeds the interval,
 * and auto-unschedules if the monitor was paused or deleted in MongoDB.
 */
const runScheduledProbe = async (monitorIdKey) => {
    if (!schedulerActive || runningProbes.has(monitorIdKey)) {
        return;
    }

    runningProbes.add(monitorIdKey);
    try {
        const monitor = await Monitor.findOne({ _id: monitorIdKey, isActive: true });
        if (!monitor) {
            unscheduleMonitor(monitorIdKey);
            return;
        }

        const { executeProbeForMonitor } = require("../services/monitor.service");
        await executeProbeForMonitor(monitor);
    } catch (error) {
        console.error(`Scheduled probe failed for monitor ${monitorIdKey}:`, error.message);
    } finally {
        runningProbes.delete(monitorIdKey);
    }
};

const unscheduleMonitor = (monitorOrId) => {
    const key = getMonitorIdKey(monitorOrId);
    if (!key) return false;

    const existing = scheduledJobs.get(key);
    if (!existing) return false;

    clearInterval(existing.timer);
    scheduledJobs.delete(key);
    return true;
};

/**
 * Schedules or updates the recurring interval timer for an active monitor.
 * Respects monitor.nextCheckAt for adaptive backoff while preserving any
 * explicit overrideIntervalMs used in tests.
 */
const scheduleMonitor = (monitor, { overrideIntervalMs } = {}) => {
    if (!schedulerActive || !monitor || !monitor.isActive) {
        return false;
    }

    const key = getMonitorIdKey(monitor);
    if (!key) return false;

    const existing = scheduledJobs.get(key);
    let intervalMs;
    let hasOverride = false;

    if (overrideIntervalMs !== undefined) {
        intervalMs = overrideIntervalMs;
        hasOverride = true;
    } else if (existing?.hasOverride) {
        return true;
    } else if (monitor.nextCheckAt) {
        const delta = new Date(monitor.nextCheckAt).getTime() - Date.now();
        intervalMs = Math.max(10000, delta);
    } else {
        intervalMs = Math.max(10000, (monitor.interval || 60) * 1000);
    }

    if (existing && existing.intervalMs === intervalMs && !hasOverride) {
        return true;
    }

    unscheduleMonitor(key);

    const timer = setInterval(() => {
        void runScheduledProbe(key);
    }, intervalMs);

    if (typeof timer.unref === "function") {
        timer.unref();
    }

    scheduledJobs.set(key, { timer, intervalMs, hasOverride });
    return true;
};

const rescheduleMonitor = (monitor) => {
    if (!schedulerActive || !monitor) {
        return false;
    }

    if (!monitor.isActive) {
        return unscheduleMonitor(monitor);
    }

    return scheduleMonitor(monitor);
};

const startScheduler = async () => {
    if (schedulerActive) {
        return scheduledJobs.size;
    }

    schedulerActive = true;
    const activeMonitors = await Monitor.find({ isActive: true }).lean();

    for (const monitor of activeMonitors) {
        scheduleMonitor(monitor);
    }

    console.log(`Monitor scheduler started (${scheduledJobs.size} active monitor(s) scheduled).`);
    return scheduledJobs.size;
};

const stopScheduler = () => {
    schedulerActive = false;
    for (const { timer } of scheduledJobs.values()) {
        clearInterval(timer);
    }
    scheduledJobs.clear();
    runningProbes.clear();
    console.log("Monitor scheduler stopped.");
};

const isSchedulerRunning = () => schedulerActive;
const getScheduledCount = () => scheduledJobs.size;

module.exports = {
    startScheduler,
    stopScheduler,
    scheduleMonitor,
    unscheduleMonitor,
    rescheduleMonitor,
    runScheduledProbe,
    isSchedulerRunning,
    getScheduledCount
};

