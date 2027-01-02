import { type BrowserContext, expect, type Page, test } from '@playwright/test';

const HERE = { latitude: 40.4406, longitude: -80.002 };
const DEGREES_PER_M = 1 / 111_195;

function squareLoop(minutes: number) {
  const distance = (minutes / 60) * 3 * 1609.344;
  const y = (distance / 4) * DEGREES_PER_M;
  const x = y / Math.cos((HERE.latitude * Math.PI) / 180);
  const corners = [[0, 0], [x, 0], [x, y], [0, y], [0, 0]];
  const line = corners.map(([dx, dy]) => [HERE.longitude + dx, HERE.latitude + dy]);
  return { line, distance, wayTypes: [[0, 4, 3]], surfaces: [[0, 4, 3]] };
}

const mockLoops = (page: Page, ...minutes: number[]) =>
  page.route('**/api/loops', (route) => route.fulfill({ json: [squareLoop(minutes.length > 1 ? minutes.shift()! : minutes[0])] }));

const allowLocation = async (context: BrowserContext) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(HERE);
};

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Counts route-coloured pixels, since the map is a canvas with nothing else to query. */
async function routePixels(page: Page): Promise<number> {
  const png = (await page.locator('.map').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const { data: rgba } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 220 && rgba[i + 1] < 90 && rgba[i + 2] > 80 && rgba[i + 2] < 160) count++;
    return count;
  }, png);
}

test.beforeEach(({ page }) => page.route('https://tiles.openfreemap.org/**', (route) => route.abort()));

test('spin, re-roll once, walk it, and find it in history', async ({ page, context }) => {
  await allowLocation(context);
  await mockLoops(page, 41, 44);
  await page.goto('/');
  await button(page, '40 min').click();
  await button(page, 'Spin').click();
  await expect(page.getByText('Shuffling loops')).toBeVisible();
  await expect(page.getByText('41 min')).toBeVisible();

  await button(page, 'Use my one re-roll').click();
  await expect(page.getByText('44 min')).toBeVisible();
  await expect(button(page, 'Use my one re-roll')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('44 min')).toBeVisible();
  await expect(button(page, 'Use my one re-roll')).toHaveCount(0);

  await button(page, 'Walk this loop').click();
  await expect(page.getByText('The blue dot is you.')).toBeVisible();
  await expect(page.locator('.me-marker')).toBeVisible();
  await expect.poll(() => routePixels(page)).toBeGreaterThan(500);

  await button(page, 'Walked it').click();
  await expect(page.getByText('Walks so far: 1')).toBeVisible();
  await page.reload();
  await button(page, 'Walks & settings').click();
  await expect(page.getByRole('listitem').filter({ hasText: '44 min' })).toBeVisible();
});

test('a walk can be cancelled from the result or partway, without being saved', async ({ page, context }, info) => {
  await allowLocation(context);
  await mockLoops(page, 21, 22);
  await page.goto('/');
  await button(page, 'Spin').click();
  await expect(button(page, 'Cancel walk')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('result.png') });
  await button(page, 'Cancel walk').click();

  await button(page, 'Spin').click();
  await button(page, 'Walk this loop').click();
  await button(page, 'Cancel walk').click();
  await expect(button(page, 'Spin')).toBeVisible();
  await button(page, 'Walks & settings').click();
  await expect(page.getByRole('listitem')).toHaveCount(0);
});

test('denied location leads to dropping a pin', async ({ page }) => {
  await mockLoops(page, 12);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_ok, fail) => fail!({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
  });
  await page.goto('/');
  await button(page, 'Spin').click();
  await expect(page.getByRole('alert')).toContainText('Location is turned off');
  await expect(button(page, 'Tap the map to drop a pin')).toBeDisabled();
  await page.locator('.map canvas').click({ position: { x: 150, y: 180 } });
  await button(page, 'Spin').click();
  await expect(page.getByText('Closest I could find to 20 min')).toBeVisible();
});

test('a failed re-roll keeps the loop and the re-roll', async ({ page, context }) => {
  await allowLocation(context);
  await mockLoops(page, 20);
  await page.goto('/');
  await button(page, 'Spin').click();
  await expect(button(page, 'Use my one re-roll')).toBeVisible();
  for (const [status, message] of [[429, 'Too many spins'], [404, 'No loop found']] as const) {
    await page.route('**/api/loops', (route) => route.fulfill({ status, json: {} }));
    await button(page, 'Use my one re-roll').click();
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(button(page, 'Use my one re-roll')).toBeVisible();
  }
});

test('a blocked street is sent with the next spin', async ({ page, context }) => {
  await allowLocation(context);
  await mockLoops(page, 20);
  await page.goto('/');
  await button(page, 'Spin').click();
  await button(page, 'Block a street').click();
  await page.locator('.map canvas').click({ position: { x: 190, y: 200 } });
  await page.getByLabel('Name').fill('Not a real path');
  await button(page, 'Block').click();
  await expect(page.getByRole('alert')).toContainText('Future loops will avoid it');
  const request = page.waitForRequest('**/api/loops');
  await button(page, 'Use my one re-roll').click();
  expect((await request).postDataJSON().avoid).toMatchObject([{ radius: 12 }]);
});

test('exported data can be imported on a clean device', async ({ page, browser }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await page.goto('/');
  await button(page, 'Walks & settings').click();
  await page.getByLabel('Slower').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export').click();
  const file = await (await download).path();
  const other = await (await browser.newContext()).newPage();
  await other.goto(page.url());
  await button(other, 'Walks & settings').click();
  await other.getByLabel('Import').setInputFiles(file);
  await expect(other.getByText('2.75 mph')).toBeVisible();
  await other.getByLabel('Import').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(other.getByText('Nothing changed')).toBeVisible();
});

test.describe('with the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('an accepted route is still drawn after reopening with no signal', async ({ page, context, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright only supports service workers in Chromium');
    await allowLocation(context);
    await mockLoops(page, 20);
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await button(page, 'Spin').click();
    await button(page, 'Walk this loop').click();
    await context.setOffline(true);
    await page.reload();
    await expect(button(page, 'Walked it')).toBeVisible();
    await expect.poll(() => routePixels(page)).toBeGreaterThan(500);
  });
});

test('nothing overflows an iPhone screen, and controls are easy to hit', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const control of await page.getByRole('button').all()) {
    const box = await control.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await button(page, 'Walks & settings').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const control of await page.locator('dialog button').all()) {
    const box = await control.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
});

test('walk preferences persist, adjust units, send prefs on spin, and render pit stop and elevation', async ({ page, context }) => {
  await allowLocation(context);
  await page.route('**/api/loops', (route) =>
    route.fulfill({
      json: [
        {
          ...squareLoop(40),
          ascent: 45,
          waterShare: 0.25,
          pitStop: { name: 'Commonplace Coffee', kind: 'coffee', point: [HERE.longitude + 0.002, HERE.latitude + 0.002] },
        },
      ],
    }),
  );

  await page.goto('/');
  await button(page, 'Green').click();
  await button(page, 'Hilly').click();
  await button(page, 'Coffee stop').click();
  await button(page, 'More (3)').click();
  await button(page, 'Miles').click();
  await button(page, 'Done').click();

  await expect(page.getByText('How far do you want to go?')).toBeVisible();
  await button(page, '2 mi').click();

  const reqPromise = page.waitForRequest('**/api/loops');
  await button(page, 'Spin').click();
  const body = (await reqPromise).postDataJSON();
  expect(body.prefs).toMatchObject({ setting: 'nature', incline: 'hilly', pitStop: 'coffee', targetUnit: 'miles' });

  await expect(page.getByText('↑ 148 ft')).toBeVisible();
  await expect(page.getByText('Commonplace Coffee')).toBeVisible();
  await expect(page.locator('.pit-stop-marker')).toBeVisible();
});

test('map stays minimal on a phone until the user spins, picks from a pin, or blocks a street', async ({ page, context }) => {
  await allowLocation(context);
  await mockLoops(page, 20);
  await page.goto('/');

  const stageHeight = () => page.locator('.stage').boundingBox().then((b) => b!.height);
  expect(await stageHeight()).toBeLessThanOrEqual(110);
  await expect(button(page, 'Spin')).toBeInViewport({ ratio: 1 });

  await button(page, 'From a pin').click();
  expect(await stageHeight()).toBeGreaterThanOrEqual(260);
  await button(page, 'From here').click();
  expect(await stageHeight()).toBeLessThanOrEqual(110);

  await button(page, 'Block a street').click();
  expect(await stageHeight()).toBeGreaterThanOrEqual(260);
  await button(page, 'Cancel').click();
  expect(await stageHeight()).toBeLessThanOrEqual(110);

  await button(page, 'Spin').click();
  await expect(button(page, 'Walk this loop')).toBeVisible();
  expect(await stageHeight()).toBeGreaterThanOrEqual(200);
});
