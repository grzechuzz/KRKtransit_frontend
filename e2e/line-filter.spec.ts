import { test, expect } from './fixtures';

test('selecting several matching lines keeps the prefix until Enter', async ({ page }) => {
  await page.route('**/v1/vehicles/positions*', route => {
    const vehicles = ['16', '163', '164', '304'].map(line => ({
      line_number: line, license_plate: line, trip_id: line, headsign: 'Test',
      latitude: 50.0647, longitude: 19.945, timestamp: new Date().toISOString(),
      shape_id: null, bearing: null,
    }));
    return route.fulfill({ json: { count: vehicles.length, vehicles } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Filtr linii/ }).click();
  const input = page.getByRole('searchbox');
  await input.fill('16');
  for (const name of ['163', '164']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(input).toHaveValue('16');
    await expect(page.getByRole('button', { name: '304', exact: true })).toBeHidden();
  }
  await expect(page.locator('.leaflet-marker-icon')).toHaveCount(2);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(page.locator('.leaflet-marker-icon')).toHaveCount(3);
});

test('search narrows the list independently of the vehicle selection', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  if (mobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  const filter = page.getByRole('button', { name: /Filtr linii/ });
  const input = page.getByRole('searchbox');
  const markers = page.locator('.leaflet-marker-icon');
  const line = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(markers).toHaveCount(2);
  const initialWidth = (await filter.boundingBox())!.width;
  await filter.click();
  await expect(input).not.toBeFocused();
  await input.fill('39');
  await expect(page.getByText('Nie znaleziono linii')).toBeVisible();
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await input.fill('30');
  await input.press('Enter');
  await expect(input).toHaveValue('30');
  await expect(line('139')).toBeHidden();
  await expect(markers).toHaveCount(2);
  await line('304').click();
  await expect(input).toHaveValue('30');
  await expect(line('139')).toBeHidden();
  if (mobile) {
    await expect(input).not.toBeFocused();
    await input.tap();
  }
  await expect(input).toBeFocused();
  await expect(markers).toHaveCount(1);
  await expect(filter).toHaveText(/^Filtr linii\s*1$/);
  await page.keyboard.type('139');
  await expect(input).toHaveValue('139');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  if (mobile) await expect(input).not.toBeFocused();
  else await expect(input).toBeFocused();
  await expect(markers).toHaveCount(2);
  await expect(filter).toHaveText(/^Filtr linii\s*2$/);
  expect((await filter.boundingBox())!.width).toBeGreaterThan(initialWidth);
  await input.fill('13');
  await input.press('Escape');
  await expect(input).toBeHidden();
  await expect(filter).toBeFocused();
  await filter.click();
  await expect(input).toHaveValue('');
  await input.fill('3');
  await line('Odznacz').click();
  await expect(input).toHaveValue('');
  await expect(filter).toHaveText(/^Filtr linii\s*0$/);
  await expect(markers).toHaveCount(0);
  await input.fill('1');
  await line('Wszystkie').click();
  await expect(filter).toHaveText('Filtr linii');
  expect((await filter.boundingBox())!.width).toBe(initialWidth);
  await expect(input).toHaveValue('');
  await expect(markers).toHaveCount(2);
  await input.fill('30');
  await page.locator('.leaflet-container').click({ position: { x: 20, y: 440 } });
  await expect(input).toBeHidden();
  await filter.click();
  await expect(input).toHaveValue('');
});
