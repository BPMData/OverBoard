// Measure ▸ (PDF app and HTML overlay): a ruler, a set square and a protractor over the page (makeInstruments in
// shared/ink-core.js). A pen line started on an edge runs along it. The Type button beside it reads Type? / Typing...
const { test } = require('@playwright/test');
const { expect, openApp, openPdf, strokes } = require('./support/app');
const { openOverlay, savedInk } = require('./support/overlay');

/* the ruler's top edge on screen: where its 0 mark is (it starts level, so the edge runs right from there) */
const rulerAt = (page) =>
  page.evaluate(() => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/.exec(
      document.querySelector('[data-instrument="ruler"]').getAttribute('transform')
    );
    return { x: +m[1], y: +m[2], turn: +m[3] };
  });
/* a shaky hand: a line that wobbles a few pixels up and down */
const shaky = (x0, y0, x1, k = 30) =>
  Array.from({ length: k + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / k, y0 + (i % 2 ? 6 : -4)]);
const spread = (p, from) => {
  const v = p.filter((_, i) => i % 2 === from);
  return Math.max(...v) - Math.min(...v);
};

test.describe('HTML overlay', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openOverlay(page);
  });

  /* a pen stroke at screen points, sent to the ink canvas like a board pen */
  const draw = (page, pts) =>
    page.evaluate(async (pts) => {
      const c = document.getElementById('ink-canvas');
      const ev = (t, x, y) =>
        c.dispatchEvent(
          new PointerEvent(t, {
            bubbles: true,
            cancelable: true,
            pointerType: 'pen',
            pointerId: 3,
            buttons: t === 'pointerup' ? 0 : 1,
            button: 0,
            clientX: x,
            clientY: y,
            screenX: x,
            screenY: y,
          })
        );
      ev('pointerdown', ...pts[0]);
      for (const p of pts.slice(1)) {
        await new Promise((r) => setTimeout(r, 4));
        ev('pointermove', ...p);
      }
      await new Promise((r) => setTimeout(r, 20));
      ev('pointerup', ...pts[pts.length - 1]);
    }, pts);

  test('Type? reads Typing... while it is on, and shares its row with Measure ▸', async ({ page }) => {
    const type = page.locator('#ink-bar [data-act="type"]'),
      measure = page.locator('#ink-bar [data-act="measure"]');
    await expect(type).toHaveText('Type?');
    await type.click();
    await expect(type).toHaveText('Typing...');
    await type.click();
    await expect(type).toHaveText('Type?');
    const a = await type.boundingBox(),
      b = await measure.boundingBox();
    expect(Math.abs(a.y - b.y)).toBeLessThan(2); // one row, split in half
    expect(await measure.getAttribute('title')).toBeTruthy();
  });

  test('Measure ▸ takes out each tool and the × puts it away; nothing is saved with the ink', async ({ page }) => {
    for (const [act, kind] of [
      ['ruler', 'ruler'],
      ['set-square', 'setSquare'],
      ['protractor', 'protractor'],
    ]) {
      await page.click('#ink-bar [data-act="measure"]');
      await expect(page.locator('#ob-measuremenu')).toBeVisible();
      await page.click(`#ob-measuremenu [data-act="${act}"]`);
      await expect(page.locator('#ob-measuremenu')).toBeHidden();
      await expect(page.locator(`[data-instrument="${kind}"]`)).toHaveCount(1);
      await expect(page.locator(`#ob-measuremenu [data-act="${act}"]`)).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(page.locator('#ink-bar [data-act="measure"]')).toHaveClass(/on/);
    await expect(page.locator('.ob-inst-chip')).toHaveCount(3);
    for (let i = 0; i < 3; i++) await page.locator('.ob-inst-chip [data-act="inst-close"]').first().click();
    await expect(page.locator('[data-instrument]')).toHaveCount(0);
    await expect(page.locator('#ink-bar [data-act="measure"]')).not.toHaveClass(/on/);
    expect((await savedInk(page)) || { periods: { P1: [] } }).toMatchObject({ periods: { P1: [] } });
  });

  test('a shaky pen line started on the ruler runs straight along its edge, and along its short end', async ({
    page,
  }) => {
    await page.click('#ink-bar [data-act="measure"]');
    await page.click('#ob-measuremenu [data-act="ruler"]');
    const r = await rulerAt(page);
    expect(r.turn).toBe(0);
    await draw(page, shaky(r.x + 40, r.y + 72 + 8, r.x + 400)); // under its bottom edge (it is 72 px wide)
    // the left end sticks out 20% of the ruler's width past the 0 mark
    const end = r.x - 72 * 0.2;
    await draw(
      page,
      Array.from({ length: 21 }, (_, i) => [end - 6 + (i % 2 ? 5 : -5), r.y + 22 + i * 2])
    );
    const s = (await savedInk(page)).periods.P1;
    expect(s).toHaveLength(2);
    expect(spread(s[0].p, 1)).toBeLessThan(0.25); // every point at the same height
    expect(spread(s[0].p, 0)).toBeGreaterThan(300);
    expect(spread(s[1].p, 0)).toBeLessThan(0.25); // the end: every point at the same x
    expect(spread(s[1].p, 1)).toBeGreaterThan(30);
  });

  test('the protractor reads the angle between its arms and draws it as ink', async ({ page }) => {
    await page.click('#ink-bar [data-act="measure"]');
    await page.click('#ob-measuremenu [data-act="protractor"]');
    await expect(page.locator('.ob-inst-chip .ob-inst-read')).toHaveText('∠ 60°');
    const arm = page.locator('[data-instrument="protractor"] [role="slider"]').nth(1);
    await arm.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.ob-inst-chip .ob-inst-read')).toHaveText('∠ 62°');
    await page.click('.ob-inst-chip [data-act="inst-ink"]');
    expect((await savedInk(page)).periods.P1).toHaveLength(3); // two arms and the arc between them
    await page.click('#ink-bar [data-act="undo"]');
    expect((await savedInk(page)).periods.P1).toHaveLength(0); // one Undo takes it all back
  });
});

test.describe('PDF app', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openApp(page);
    await openPdf(page, 'worksheet.pdf');
  });

  /* screen point to page 1's points (the inverse of __t.client) */
  const toPage = (page, pts) =>
    page.evaluate(
      (pts) =>
        pts.map(([x, y]) => {
          const { viewer } = window.__overboard,
            r = viewer.pages[0].el.getBoundingClientRect(),
            z = viewer.zoom;
          return [(x - r.left) / z - 36, (y - r.top) / z];
        }),
      pts
    );

  test('Type? and Typing..., and a shaky line along the ruler comes out straight', async ({ page }) => {
    const type = page.locator('#ink-bar [data-act="type"]');
    await expect(type).toHaveText('Type?');
    await type.click();
    await expect(type).toHaveText('Typing...');
    await type.click();
    await page.click('#ink-bar [data-act="measure"]');
    await page.click('#ob-measuremenu [data-act="ruler"]');
    const r = await rulerAt(page);
    const pts = await toPage(page, shaky(r.x + 40, r.y + 72 + 8, r.x + 400));
    await page.evaluate((pts) => __t.stroke(1, pts), pts);
    const s = await strokes(page);
    expect(s).toHaveLength(1);
    expect(spread(s[0].p, 1)).toBeLessThan(0.25);
    expect(spread(s[0].p, 0)).toBeGreaterThan(100);
  });

  test('the measuring tools keep their size in centimetres when the page zooms', async ({ page }) => {
    await page.click('#ink-bar [data-act="measure"]');
    await page.click('#ob-measuremenu [data-act="ruler"]');
    // screen px from the ruler's 1 cm mark to its 2 cm mark: a centimetre of the PDF (72 points to the inch)
    const cm = () =>
      page.evaluate(() => {
        const at = (n) =>
          +[...document.querySelectorAll('[data-instrument="ruler"] text')]
            .find((t) => t.textContent === n)
            .getAttribute('x');
        return at('2') - at('1');
      });
    const zoom = () => page.evaluate(() => window.__overboard.viewer.zoom);
    const z0 = await zoom();
    expect(await cm()).toBeCloseTo((72 * z0) / 2.54, 1);
    await page.click('#ink-bar [data-act="zoom-in"]');
    await expect.poll(zoom).not.toBe(z0);
    expect(await cm()).toBeCloseTo((72 * (await zoom())) / 2.54, 1);
  });
});
