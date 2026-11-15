import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkPrimitives } from './primitives.browser.mjs';
import { checkAdminSession } from './session.browser.mjs';
import { checkOwnerEditor } from './owner-editor.browser.mjs';
import { checkRentalPackageEditor } from './rental-package-editor.browser.mjs';
import { checkPublicCatalog } from './public-catalog.browser.mjs';
import { checkAvailability } from './availability.browser.mjs';
import { checkCheckout } from './checkout.browser.mjs';
import { checkBooking } from './booking.browser.mjs';
import { checkPayments } from './payments.browser.mjs';
import { checkPaymentAdmin } from './payment-admin.browser.mjs';
import { checkReservations } from './reservations.browser.mjs';
import { checkInventory } from './inventory.browser.mjs';
import { checkFulfillment } from './fulfillment.browser.mjs';
import { checkReturns } from './returns.browser.mjs';
import { checkDashboard } from './dashboard.browser.mjs';
import { checkCustomers } from './customers.browser.mjs';
import { checkExpenses } from './expenses.browser.mjs';
import { checkReports } from './reports.browser.mjs';

const require = createRequire(import.meta.url);
const next = require.resolve('next/dist/bin/next');
const cwd = fileURLToPath(new URL('../', import.meta.url));

for (const mode of ['start', 'dev']) {
  test(
    `${mode} serves customer/admin shells and no business API`,
    { timeout: 150000 },
    async (context) => {
      const probe = createServer();
      probe.listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const address = probe.address();
      assert.ok(address && typeof address !== 'string');
      const port = address.port;
      await new Promise((resolve, reject) =>
        probe.close((error) => (error ? reject(error) : resolve(undefined))),
      );
      const child = spawn(
        process.execPath,
        [next, mode, '--hostname', '127.0.0.1', '--port', String(port)],
        {
          cwd,
          env: {
            ...process.env,
            NODE_ENV: mode === 'start' ? 'production' : 'development',
            NEXT_TELEMETRY_DISABLED: '1',
            LUMORA_DEV_API_ORIGIN: '',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let logs = '';
      child.stdout.on('data', (chunk) => {
        logs += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        logs += String(chunk);
      });
      const exited = once(child, 'exit');
      child.on('error', () => {});
      try {
        const base = `http://127.0.0.1:${port}`;
        let home;
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          if (child.exitCode !== null) assert.fail(logs);
          try {
            home = await fetch(base, { signal: AbortSignal.timeout(15000) });
            break;
          } catch {
            await delay(200);
          }
        }
        assert.ok(home, `Frontend did not start: ${logs}`);
        assert.equal(home.status, 200, logs);
        const html = await home.text();
        assert.match(html, /lang="id"/);
        assert.match(html, /Sewa Standing Rotary Hantaran/);
        assert.match(html, /Lewati ke konten/);
        assert.match(html, /noindex/);
        const admin = await fetch(`${base}/admin`);
        assert.equal(admin.status, 200, logs);
        assert.match(await admin.text(), /Memeriksa sesi administrasi/);
        const users = await fetch(`${base}/admin/settings/users`);
        assert.equal(users.status, 200, logs);
        for (const shell of [admin, users]) {
          assert.match(
            shell.headers.get('cache-control') ?? '',
            /\bno-store\b/,
          );
          assert.match(shell.headers.get('x-robots-tag') ?? '', /\bnoindex\b/);
          assert.equal(shell.headers.get('referrer-policy'), 'no-referrer');
        }
        const usersHtml = await users.text();
        assert.match(usersHtml, /Akses pengguna/);
        assert.match(usersHtml, /Memeriksa sesi administrasi/);
        assert.doesNotMatch(
          usersHtml,
          /owner@example|password_hash|csrf_token/,
        );
        assert.equal((await fetch(`${base}/api/health`)).status, 404);
        if (mode === 'start')
          await context.test(
            'accessible primitives: keyboard, dialog, states, contrast and responsive controls',
            () => checkPrimitives(base),
          );
        if (mode === 'start')
          await context.test(
            'admin sign-in, navigation, privacy and session recovery',
            () => checkAdminSession(base),
          );
        if (mode === 'start')
          await context.test('Owner product/settings editor journeys', () =>
            checkOwnerEditor(base),
          );
        if (mode === 'start')
          await context.test(
            'Owner rental packages, exact tariffs and responsive review',
            () => checkRentalPackageEditor(base),
          );
        if (mode === 'start')
          await context.test('Public catalog and legal page journeys', () =>
            checkPublicCatalog(base),
          );
        if (mode === 'start')
          await context.test(
            'Availability selection, conflict and stale response recovery',
            () => checkAvailability(base),
          );
        if (mode === 'start')
          await context.test(
            'Guest checkout, precise quote and safe idempotent retry',
            () => checkCheckout(base),
          );
        if (mode === 'start')
          await context.test(
            'Private booking lookup, lifecycle and session privacy',
            () => checkBooking(base),
          );
        if (mode === 'start')
          await context.test(
            'Snap return, scoped final payment and interrupted recovery',
            () => checkPayments(base),
          );
        if (mode === 'start')
          await context.test(
            'Admin payment ledger, manual/refund/review and privacy journeys',
            () => checkPaymentAdmin(base),
          );
        if (mode === 'start')
          await context.test(
            'Admin reservation commands, calendar and session privacy',
            () => checkReservations(base),
          );
        if (mode === 'start')
          await context.test(
            'Physical inventory, maintenance, private photos and safe retry',
            () => checkInventory(base),
          );
        if (mode === 'start')
          await context.test(
            'Delivery and pickup staging, private evidence and safe retry',
            () => checkFulfillment(base),
          );
        if (mode === 'start')
          await context.test(
            'Per-unit returns, deposit validation and safe retry',
            () => checkReturns(base),
          );
        if (mode === 'start')
          await context.test(
            'Operational dashboard privacy, exact amounts and recovery',
            () => checkDashboard(base),
          );
        if (mode === 'start')
          await context.test(
            'Customer search, scope and rental history navigation',
            () => checkCustomers(base),
          );
        if (mode === 'start')
          await context.test(
            'Expense recording, private proof and safe retry',
            () => checkExpenses(base),
          );
        if (mode === 'start')
          await context.test(
            'Owner cash reporting, exact amounts and period filters',
            () => checkReports(base),
          );
      } finally {
        if (process.platform === 'win32') {
          // Next dev can spawn a worker: terminate only this exact child tree.
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
          });
        } else {
          child.kill('SIGTERM');
        }
        await exited;
      }
    },
  );
}
