'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Acknowledge only after the payload is on disk. Files survive both DB outages
// and PM2 restarts; the handler must be idempotent before a file can be retried.
function createWebhookInbox({ directory, handle, logger = console, intervalMs = 5000, autoStart = true }) {
    let running = false;
    let stopped = false;
    let lastStamp = 0;
    let writing = Promise.resolve();
    async function ensureDirectory() { await fs.mkdir(directory, { recursive: true, mode: 0o700 }); }
    async function syncDirectory() {
        if (process.platform === 'win32') return;
        const dir = await fs.open(directory, 'r');
        try { await dir.sync(); } finally { await dir.close(); }
    }
    async function write(filename, value) {
        const temp = filename + '.' + randomUUID() + '.tmp';
        try {
            const file = await fs.open(temp, 'wx', 0o600);
            try { await file.writeFile(JSON.stringify(value)); await file.sync(); }
            finally { await file.close(); }
            await fs.rename(temp, filename);
            await syncDirectory();
        } finally { await fs.unlink(temp).catch(() => {}); }
    }
    const report = error => logger.error('[Webhook J&T] Lỗi hàng chờ:', error.code || error.name);
    async function drain() {
        if (running || stopped) return;
        running = true;
        try {
            await ensureDirectory();
            const files = (await fs.readdir(directory)).filter(name => /^\d+-[a-f0-9-]+\.json$/.test(name)).sort();
            let handled = 0;
            const blockedBills = new Set();
            for (const name of files) {
                if (stopped || handled >= 50) break;
                const filename = path.join(directory, name);
                let job;
                try { job = JSON.parse(await fs.readFile(filename, 'utf8')); }
                catch (error) { report(error); continue; }
                if (blockedBills.has(job.payload.billCode)) continue;
                if (Number(job.nextAttemptAt || 0) > Date.now()) {
                    blockedBills.add(job.payload.billCode);
                    continue;
                }
                handled++;
                try {
                    await handle(job.payload);
                    await fs.unlink(filename);
                    await syncDirectory();
                    if (job.attempts) logger.info('[Webhook J&T] Đã xử lý lại thành công. Bill:', job.payload.billCode);
                } catch (error) {
                    blockedBills.add(job.payload.billCode);
                    job.attempts = Number(job.attempts || 0) + 1;
                    job.nextAttemptAt = Date.now() + Math.min(300000, 5000 * (2 ** Math.min(job.attempts - 1, 6)));
                    job.lastError = String(error.code || error.name || 'Error').slice(0, 100);
                    await write(filename, job);
                    logger.error('[Webhook J&T] Đã giữ webhook để thử lại. Bill:', job.payload.billCode, 'Lỗi:', job.lastError);
                }
            }
        } finally { running = false; }
    }
    function enqueue(payload) {
        const stored = writing.then(async () => {
            await ensureDirectory();
            lastStamp = Math.max(Date.now(), lastStamp + 1);
            await write(path.join(directory, lastStamp + '-' + randomUUID() + '.json'), {
                payload, attempts: 0, nextAttemptAt: 0
            });
        });
        writing = stored.catch(() => {});
        return stored.then(() => {
            if (autoStart && !stopped) setImmediate(() => drain().catch(report));
        });
    }
    const timer = autoStart ? setInterval(() => drain().catch(report), intervalMs) : null;
    timer?.unref();
    if (autoStart) setImmediate(() => drain().catch(report));
    return { enqueue, drain, stop() { stopped = true; if (timer) clearInterval(timer); } };
}

module.exports = { createWebhookInbox };
