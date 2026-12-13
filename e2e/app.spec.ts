import { test, expect } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('krk-transit-language')) localStorage.setItem('krk-transit-language', 'pl');
  });
});

test('loads Inter with Polish characters from the app origin', async ({ page }) => {
  const fontRequests: URL[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.resourceType() === 'font' || url.hostname === 'fonts.googleapis.com') {
      fontRequests.push(url);
    }
  });
  await page.goto('/about');
  const faces = await page.evaluate(async () => {
    const family = getComputedStyle(document.body).fontFamily;
    const loaded = await document.fonts.load(`700 16px ${family}`, 'Zażółć gęślą jaźń');
    return loaded.map(face => face.family);
  });
  expect(faces).toContain('Inter Variable');
  expect(fontRequests.length).toBeGreaterThan(0);
  for (const url of fontRequests) expect(url.origin).toBe(new URL(page.url()).origin);
});

test('direct routes, history, theme and language survive reloads', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/map/?line=304#live');
  await expect(page).toHaveURL('/?line=304#live');
  await expect(page.locator('.leaflet-marker-icon').first()).toBeVisible();
  await page.goto('/about');
  await page.getByRole('button', { name: /KRK\s*TRANSIT/i }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('.leaflet-marker-icon').first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/about');
  await expect(page.getByText('Źródła danych', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to light theme' }).or(page.getByRole('button', { name: /jasny/ })).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: /angielski|English/ }).click();
  await page.getByRole('button', { name: 'Switch to English', exact: true }).last().click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  if (info.project.name === 'mobile') await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
});

test('follows the system theme until a manual choice', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('krk-transit-theme'))).toBeNull();
  await page.getByRole('button', { name: /jasny/ }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
});

for (const theme of ['light', 'dark']) {
  test(`map panels coordinate correctly in ${theme} mode`, async ({ page }, info) => {
    await page.addInitScript(value => localStorage.setItem('krk-transit-theme', value), theme);
    if (info.project.name === 'mobile' && theme === 'light') await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/');
    await page.locator('.leaflet-marker-icon').filter({ hasText: '304' }).click();
    // The visible button selects the mobile or desktop rendering without relying on DOM order.
    const stops = page.getByRole('button', { name: /Najbliższe przystanki/ }).filter({ visible: true });
    const filter = page.getByRole('button', { name: /Filtr linii/ });
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(page.getByText(/TEST304/).filter({ visible: true })).toBeVisible();
    await expect(stops).toHaveAttribute('aria-expanded', info.project.name === 'mobile' ? 'false' : 'true');
    if (info.project.name === 'mobile') {
      await stops.click();
      await expect(stops).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('table').filter({ visible: true })).toContainText('Prokocim Szpitale Uniwersyteckie');
      await filter.click();
      await expect(stops).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('button', { name: 'Wszystkie', exact: true })).toBeVisible();
      await menu.click();
      await expect(page.getByRole('button', { name: 'Wszystkie', exact: true })).toBeHidden();
      await expect(menu).toHaveAttribute('aria-expanded', 'true');
      await stops.click();
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
      await page.locator('.leaflet-marker-icon').filter({ hasText: '139' }).click();
      await expect(stops).toHaveAttribute('aria-expanded', 'false');
      await stops.click();
      await page.getByRole('button', { name: 'Zamknij', exact: true }).filter({ visible: true }).click();
      await page.locator('.leaflet-marker-icon').filter({ hasText: '304' }).click();
      await expect(stops).toHaveAttribute('aria-expanded', 'false');
      const mobileViewport = page.viewportSize()!;
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(stops).toHaveAttribute('aria-expanded', 'true');
      await filter.click();
      await expect(stops).toHaveAttribute('aria-expanded', 'true');
      await page.setViewportSize(mobileViewport);
      await expect(stops).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('button', { name: 'Wszystkie', exact: true })).toBeHidden();
    } else {
      await filter.click();
      await expect(stops).toHaveAttribute('aria-expanded', 'true');
    }
    await filter.click();
    if (info.project.name === 'desktop') await filter.click();
    await page.getByRole('button', { name: 'Odznacz', exact: true }).click();
    await expect(page.locator('.leaflet-marker-icon')).toHaveCount(0);
    await page.getByRole('button', { name: '304', exact: true }).click();
    await expect(page.locator('.leaflet-marker-icon')).toHaveCount(1);
    await expect(page.locator('.leaflet-marker-icon')).toContainText('304');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('statistics validate input, save filters and show actual event dates', async ({ page, apiRequests }, info) => {
  await page.goto('/stats');
  const background = () => page.locator('form').evaluate(form => getComputedStyle(form, '::before').maskImage);
  if (info.project.name === 'desktop') expect(await background()).toContain('stats-network');
  else expect(await background()).toBe('none');
  const search = page.getByRole('button', { name: 'Szukaj', exact: true });
  await expect(search).toBeDisabled();
  await page.getByLabel('Numer linii', { exact: true }).fill('@@');
  await search.click();
  await expect(page.getByRole('alert')).toContainText('Numer linii');
  expect(apiRequests).toHaveLength(0);
  await page.getByLabel('Numer linii', { exact: true }).fill('304');
  await page.locator('#start-hero').fill('2026-03-12');
  await page.locator('#end-hero').fill('2026-03-13');
  await page.getByRole('switch', { name: /Uwzględnij estymacje/ }).click();
  await search.click();
  await expect(page.getByRole('heading', { name: 'Punktualność', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/estimated=1/);
  expect(await background()).toBe('none');
  await expect.poll(() => apiRequests.filter(url => url.includes('/stats/')).length).toBe(4);
  expect(apiRequests.every(url => url.includes('include_estimated=true'))).toBe(true);
  const result = info.project.name === 'mobile'
    ? page.getByRole('list', { name: 'Opóźnienia między przystankami', exact: true })
    : page.getByRole('table', { name: 'Opóźnienia między przystankami', exact: true });
  await expect(result).toContainText('Pędzichów');
  await expect(result).toContainText('+2 min 29 sek');
  const actualDate = result.getByText('04.11.2026', { exact: true });
  await expect(actualDate).toHaveAttribute('datetime', '2026-11-03T23:05:00Z');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Punktualność', exact: true })).toBeVisible();
  await expect(page.locator('#start-hero')).toHaveValue('2026-03-12');
  await expect(page.locator('#stats-results')).toBeFocused();
  await expect(page.locator('#stats-results')).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveCSS('outline-style', 'solid');
});

test('missing statistics show a readable error without empty result sections', async ({ page }) => {
  await page.goto('/stats?line=999&from=2026-03-12&to=2026-03-13');
  await expect(page.getByRole('alert')).toContainText('Nie znaleziono danych dla linii 999');
  await expect(page.getByRole('heading', { name: 'Punktualność', exact: true })).toBeHidden();
});

test('unknown trip progress displays a message instead of an empty timetable', async ({ page }, info) => {
  await page.route('**/upcoming-stops', r => r.fulfill({
    json: { trip_id: 'trip-304', status: 'UNKNOWN', observed_at: new Date().toISOString(), stops: [] },
    headers: { 'access-control-allow-origin': '*' },
  }));
  await page.goto('/');
  await page.locator('.leaflet-marker-icon').filter({ hasText: '304' }).click();
  if (info.project.name === 'mobile') await page.getByRole('button', { name: /Najbliższe przystanki/ }).filter({ visible: true }).click();
  await expect(page.getByRole('status').filter({ visible: true })).toHaveText('Brak danych o postępie');
  await expect(page.getByRole('table').filter({ visible: true })).toHaveCount(0);
});
