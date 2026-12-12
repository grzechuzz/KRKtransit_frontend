import { test, expect } from './fixtures';

test('highlights a trip without replacing other vehicles or clearing the filter', async ({ page }, info) => {
  await page.route('**/v1/vehicles/positions*', route => {
    const vehicles = ['304', '304', '139', '179'].map((line, i) => ({
      line_number: line, license_plate: 'TEST' + i, trip_id: 'trip-' + line,
      // The third vehicle sits directly on the stop and route endpoint in fixtures.ts.
      headsign: 'Test', latitude: i === 2 ? 50.07 : 50.0647,
      longitude: i === 2 ? 19.95 : 19.945 + (i - 1) * 0.012,
      shape_id: 'shape-304', bearing: null, timestamp: new Date().toISOString(),
    }));
    return route.fulfill({ json: { count: vehicles.length, vehicles } });
  });
  await page.goto('/');
  const filter = page.getByRole('button', { name: /Filtr linii/ });
  await filter.click();
  for (const name of ['304', '139']) await page.getByRole('button', { name, exact: true }).click();
  await filter.click();
  const vehicles = page.locator('.live-vehicle');
  const [same, selected, other] = [vehicles.nth(0), vehicles.nth(1), vehicles.nth(2)];
  await expect(vehicles).toHaveCount(3);
  const original = await same.locator('svg').elementHandle();
  const originalWidth = (await other.boundingBox())!.width;
  const drawingWidth = () => other.locator('svg').evaluate(svg => svg.getBoundingClientRect().width);
  await selected.click();
  await page.mouse.move(0, 0);
  await expect(selected).toHaveCSS('opacity', '1');
  await expect(selected).toHaveCSS('outline-style', 'none');
  await expect(same).toHaveCSS('opacity', '1');
  await expect(other).toHaveCSS('opacity', '0.4');
  expect((await other.boundingBox())!.width).toBe(originalWidth);
  expect(await drawingWidth()).toBe(originalWidth * 0.75);
  await expect(other).toHaveCSS('transition-duration', '0s');
  await expect(page.locator('.trip-route path')).toHaveCSS('pointer-events', 'none');
  await expect(page.locator('.trip-stops path').first()).toBeVisible();
  const zIndex = (selector: string) => page.locator(selector).evaluate(el => Number(getComputedStyle(el).zIndex));
  const sameLineZ = await same.evaluate(el => Number(getComputedStyle(el).zIndex));
  expect(await zIndex('.leaflet-marker-pane')).toBeGreaterThan(await zIndex('.trip-stops'));
  expect(await zIndex('.trip-stops')).toBeGreaterThan(await zIndex('.trip-route'));
  expect(await zIndex('.live-vehicle.is-selected')).toBeGreaterThan(sameLineZ);
  if (info.project.name === 'desktop') {
    await other.hover();
    await expect(other).toHaveCSS('opacity', '1');
    expect(await drawingWidth()).toBe(originalWidth);
  }
  if (info.project.name === 'mobile') await other.tap();
  else await other.click();
  await page.mouse.move(0, 0);
  await expect(other).toHaveClass(/is-selected/);
  await expect(selected).toHaveCSS('opacity', '0.4');
  await expect(same.locator('svg')).toHaveCount(1);
  expect(await original.evaluate(node => node.isConnected)).toBe(true);
  await page.getByRole('button', { name: 'Zamknij', exact: true }).filter({ visible: true }).click();
  await expect(vehicles).toHaveCount(3);
  await expect(same).toBeVisible();
  await expect(filter).toHaveText(/2$/);
  for (const marker of [same, selected, other]) await expect(marker).toHaveCSS('opacity', '1');
  await selected.click();
  await page.locator('.leaflet-container').click({ position: { x: 30, y: 80 } });
  await expect(page.locator('.live-vehicle.is-selected')).toHaveCount(0);
  await expect(filter).toHaveText(/2$/);
  expect(await drawingWidth()).toBe(originalWidth);
});
