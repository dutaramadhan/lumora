import assert from 'node:assert/strict';

export const releaseWidths = [375, 390, 430, 768, 1024, 1280, 1440];

export async function assertResponsive(page, label) {
  const original = page.viewportSize();
  try {
    for (const width of releaseWidths) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        `${label} overflows at ${width}px`,
      );
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
}
