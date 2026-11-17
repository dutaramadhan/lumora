import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Exercise the real production screen with deterministic API responses. Backend
// authorization, mutations and audit remain in the PostgreSQL integration suite.
export async function checkPrimitives(base) {
  const channel = process.env.PLAYWRIGHT_CHANNEL;
  if (channel && !['msedge', 'chrome'].includes(channel))
    throw new Error('Unsupported browser channel');
  const browser = await chromium.launch({
    headless: true,
    ...(channel ? { channel } : {}),
  });
  let checks = 0;
  const owner = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'owner@example.test',
    role: 'OWNER',
    is_active: true,
    version: 1,
  };
  const admin = {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'admin@example.test',
    role: 'ADMIN',
    is_active: false,
    version: 1,
  };
  try {
    for (const role of ['anonymous', 'ADMIN', 'OWNER']) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      let items = [owner, admin];
      let saves = 0;
      let failure = '';
      let empty = role === 'OWNER';
      let releaseSave;
      const saveGate = new Promise((resolve) => {
        releaseSave = resolve;
      });
      let releaseSession;
      const sessionGate = new Promise((resolve) => {
        releaseSession = resolve;
      });
      await page.route('**/api/admin/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const send = (json, status = 200) =>
          route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(json),
          });
        if (path.endsWith('/me')) {
          await sessionGate;
          return role === 'anonymous'
            ? send({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401)
            : send({
                data: {
                  user: { id: role === 'OWNER' ? owner.id : admin.id, role },
                  csrf_token: 'a'.repeat(64),
                },
              });
        }
        assert.equal(
          role,
          'OWNER',
          'non-Owner must not fetch private user records',
        );
        if (request.method() === 'GET')
          return send({
            data: { items: empty ? [] : items },
            meta: {
              pagination: {
                page: 1,
                page_size: 20,
                total: empty ? 0 : items.length,
              },
            },
          });
        saves++;
        assert.equal(request.headers()['x-csrf-token'], 'a'.repeat(64));
        if (failure)
          return send(
            { error: { code: failure } },
            failure === 'AUTHENTICATION_REQUIRED' ? 401 : 409,
          );
        await saveGate;
        const input = request.postDataJSON();
        assert.equal(input.email, 'new@example.test');
        assert.equal(input.role, 'ADMIN');
        assert.equal(input.password, 'browser-only-long-password');
        const user = {
          ...admin,
          id: '33333333-3333-4333-8333-333333333333',
          email: input.email,
          is_active: true,
        };
        items = [...items, user];
        return send({ data: { user } }, 201);
      });
      try {
        await page.goto(`${base}/admin/settings/users`);
        const screen = page.getByRole('region', {
          name: 'Pengelolaan akses pengguna',
        });
        await page
          .getByRole('status')
          .filter({ hasText: 'Memeriksa sesi administrasi' })
          .waitFor();
        checks++;
        releaseSession();
        if (role !== 'OWNER') {
          if (role === 'anonymous')
            await page
              .getByRole('heading', { name: 'Masuk administrasi', exact: true })
              .waitFor();
          else
            await page
              .getByRole('alert')
              .filter({ hasText: 'hanya dapat diakses oleh Owner' })
              .waitFor();
          assert.equal(
            await screen
              .getByRole('button', { name: 'Tambah pengguna', exact: true })
              .count(),
            0,
          );
          checks++;
          continue;
        }
        await screen
          .getByRole('status')
          .filter({ hasText: 'Belum ada pengguna' })
          .waitFor();
        checks++;
        empty = false;
        await screen.getByRole('button', { name: 'Muat ulang daftar' }).click();
        const add = screen.getByRole('button', {
          name: 'Tambah pengguna',
          exact: true,
        });
        await add.waitFor();
        // The empty state also has an Add button. Wait for refreshed records,
        // rather than treating that pre-existing button as a completed reload.
        await screen.getByText('Aktif', { exact: true }).waitFor();
        await screen.getByText('Nonaktif', { exact: true }).waitFor();
        assert.equal(
          await screen.getByText('Aktif', { exact: true }).count(),
          1,
        );
        assert.equal(
          await screen.getByText('Nonaktif', { exact: true }).count(),
          1,
        );
        checks++;
        const list = screen.getByRole('table', { name: 'Daftar pengguna' });
        const originalViewport = page.viewportSize();
        await page.setViewportSize({ width: 1440, height: 900 });
        assert.ok(
          await list.evaluate((element) => {
            const rows = Array.from(element.querySelectorAll('tbody tr'));
            const bounds = (row, index) =>
              row.children[index].getBoundingClientRect();
            return (
              rows.length >= 2 &&
              [0, 1, 2].every(
                (column) =>
                  Math.abs(
                    bounds(rows[0], column).left - bounds(rows[1], column).left,
                  ) < 1,
              ) &&
              Math.abs(bounds(rows[0], 3).right - bounds(rows[1], 3).right) < 1
            );
          }),
          'Desktop user columns align across account rows',
        );
        await page.setViewportSize(originalViewport);
        await add.click();
        const email = screen.getByLabel('Email (wajib)', { exact: true });
        assert.ok(
          await email.evaluate((field) =>
            Boolean(
              field
                .closest('form')
                ?.compareDocumentPosition(
                  document.querySelector('[aria-label="Daftar pengguna"]'),
                ) & Node.DOCUMENT_POSITION_FOLLOWING,
            ),
          ),
        );
        const password = screen.getByLabel('Kata sandi awal (wajib)', {
          exact: true,
        });
        const submit = screen.getByRole('button', {
          name: 'Buat pengguna',
          exact: true,
        });
        await email.fill('invalid');
        await password.fill('browser-only-long-password');
        await submit.click();
        await screen
          .getByText('Masukkan email yang valid.', { exact: true })
          .waitFor();
        assert.equal(await email.getAttribute('aria-invalid'), 'true');
        const emailDescription = await email.getAttribute('aria-describedby');
        assert.ok(emailDescription);
        assert.equal(
          await page.locator(`[id="${emailDescription}"]`).innerText(),
          'Masukkan email yang valid.',
        );
        assert.equal(saves, 0);
        checks++;
        await email.fill('new@example.test');
        assert.equal(await email.getAttribute('aria-invalid'), null);
        const help = await password.getAttribute('aria-describedby');
        assert.ok(help);
        assert.match(
          await page.locator(`[id="${help}"]`).innerText(),
          /8–128 karakter/,
        );
        checks++;
        const roleSelect = screen.getByLabel('Peran', { exact: true });
        await email.focus();
        await page.keyboard.press('Tab');
        assert.equal(
          await roleSelect.evaluate(
            (element) => element === document.activeElement,
          ),
          true,
        );
        checks++;
        await submit.click();
        const dialog = page.getByRole('dialog', {
          name: 'Konfirmasi akses pengguna',
        });
        await dialog.waitFor();
        assert.equal(
          await dialog.evaluate((element) => element.matches(':modal')),
          true,
        );
        assert.equal(
          await dialog
            .getByRole('heading')
            .evaluate((element) => element === document.activeElement),
          true,
        );
        assert.equal(saves, 0);
        checks++;
        const cancel = dialog.getByRole('button', {
          name: 'Kembali ke formulir',
        });
        const confirm = dialog.getByRole('button', {
          name: 'Konfirmasi dan simpan',
        });
        await confirm.focus();
        await page.keyboard.press('Tab');
        assert.equal(
          await cancel.evaluate(
            (element) => element === document.activeElement,
          ),
          true,
        );
        await page.keyboard.press('Shift+Tab');
        assert.equal(
          await confirm.evaluate(
            (element) => element === document.activeElement,
          ),
          true,
        );
        checks++;
        await email.evaluate((element) => element.focus());
        assert.equal(
          await dialog.evaluate((element) =>
            element.contains(document.activeElement),
          ),
          true,
        );
        checks++;
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(
          await submit.evaluate(
            (element) => element === document.activeElement,
          ),
          true,
        );
        assert.equal(await email.inputValue(), 'new@example.test');
        assert.equal(saves, 0);
        checks++;
        await submit.click();
        await dialog.waitFor();
        await cancel.click();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(
          await submit.evaluate(
            (element) => element === document.activeElement,
          ),
          true,
        );
        checks++;
        await submit.click();
        await dialog.waitFor();
        await confirm.click();
        const pending = screen.getByRole('button', {
          name: 'Menyimpan…',
          exact: true,
        });
        await pending.waitFor();
        assert.equal(await pending.isDisabled(), true);
        assert.equal(await pending.getAttribute('aria-busy'), 'true');
        assert.equal(
          await screen
            .getByRole('heading', { name: 'Tambah pengguna', exact: true })
            .evaluate((element) => element === document.activeElement),
          true,
        );
        await pending.evaluate((element) => element.click());
        assert.equal(saves, 1);
        checks++;
        releaseSave();
        await screen
          .getByRole('button', { name: 'Ubah akses new@example.test' })
          .waitFor();
        assert.match(
          await screen.getByRole('status').innerText(),
          /Akses tersimpan/,
        );
        checks++;
        await screen
          .getByRole('button', { name: 'Ubah akses owner@example.test' })
          .click();
        await screen.getByLabel('Akses aktif', { exact: true }).uncheck();
        const edit = screen.getByRole('button', {
          name: 'Simpan perubahan akses',
          exact: true,
        });
        await edit.click();
        await dialog.waitFor();
        assert.match(await dialog.innerText(), /Nonaktif/);
        failure = 'LAST_ACTIVE_OWNER';
        await confirm.click();
        await screen
          .getByRole('alert')
          .filter({ hasText: 'Owner aktif terakhir' })
          .waitFor();
        assert.equal(
          await screen
            .getByLabel('Email (wajib)', { exact: true })
            .inputValue(),
          'owner@example.test',
        );
        checks++;
        for (const width of [375, 390, 430, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          assert.equal(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
            true,
            `page overflow at ${width}`,
          );
          await edit.click();
          await dialog.waitFor();
          assert.equal(
            await dialog.evaluate(
              (element) => element.scrollWidth <= element.clientWidth,
            ),
            true,
            `dialog overflow at ${width}`,
          );
          assert.equal(
            await confirm.evaluate((element) => {
              const r = element.getBoundingClientRect();
              return r.width >= 44 && r.height >= 44;
            }),
            true,
          );
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
          checks++;
        }
        const metrics = await screen.evaluate((element) => {
          const rgb = (value) =>
            (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
          const luminance = (value) =>
            rgb(value)
              .map((c) => {
                c /= 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              })
              .reduce(
                (sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index],
                0,
              );
          const ratio = (a, b) => {
            const x = luminance(a),
              y = luminance(b);
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
          };
          const background = (node) => {
            for (let target = node; target; target = target.parentElement) {
              const color = getComputedStyle(target).backgroundColor;
              if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent')
                return color;
            }
            return 'rgb(255,255,255)';
          };
          const results = [];
          for (const node of element.querySelectorAll(
            'button,input,select,label,p,span,strong,h2',
          )) {
            if (
              !node.getClientRects().length ||
              (!node.textContent?.trim() && !node.matches('input,select'))
            )
              continue;
            const css = getComputedStyle(node);
            results.push({
              text: node.textContent?.slice(0, 32) ?? node.tagName,
              ratio: ratio(css.color, background(node)),
            });
          }
          const controls = [
            ...element.querySelectorAll('input:not([type=checkbox]),select'),
          ].map((node) => {
            const css = getComputedStyle(node);
            return ratio(css.borderTopColor, css.backgroundColor);
          });
          return { results, controls };
        });
        assert.ok(metrics.results.length > 10);
        for (const item of metrics.results)
          assert.ok(
            item.ratio >= 4.5,
            `text contrast ${item.text}: ${item.ratio}`,
          );
        assert.ok(metrics.controls.every((value) => value >= 3));
        checks++;
        const sample = screen.getByRole('button', {
          name: 'Tambah pengguna',
          exact: true,
        });
        assert.equal(
          await sample.evaluate(
            (element) => getComputedStyle(element).transitionDuration,
          ),
          '0s',
        );
        checks++;
        await sample.focus();
        assert.equal(
          await sample.evaluate(
            (element) => getComputedStyle(element).outlineStyle,
          ),
          'solid',
        );
        checks++;
        if (process.env.UI_SCREENSHOT_DIR) {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({
            path: `${process.env.UI_SCREENSHOT_DIR}/issue22-mobile.png`,
            fullPage: true,
          });
          await edit.click();
          await dialog.waitFor();
          await page.screenshot({
            path: `${process.env.UI_SCREENSHOT_DIR}/issue22-dialog.png`,
          });
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
        }
        failure = 'AUTHENTICATION_REQUIRED';
        await edit.click();
        await dialog.waitFor();
        await confirm.click();
        await page
          .getByRole('status')
          .filter({ hasText: 'Sesi berakhir' })
          .waitFor();
        assert.equal(
          await screen
            .getByRole('button', { name: 'Tambah pengguna', exact: true })
            .count(),
          0,
        );
        checks++;
        assert.deepEqual(errors, []);
        checks++;
      } finally {
        releaseSession();
        releaseSave();
        await context.close();
      }
    }
    console.info(`Accessible UI browser checks passed: ${checks}`);
  } finally {
    await browser.close();
  }
}
