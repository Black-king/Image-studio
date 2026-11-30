// Screenshots the served Astryx build at the desktop and phone breakpoints.
// Run from mobile/web-react: node scripts/preview.mjs
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';

const BASE = process.env.PREVIEW_URL || 'http://127.0.0.1:8787';
const OUT = 'preview';

await mkdir(OUT, {recursive: true});

const browser = await chromium.launch();

// A saved config keeps the first-run settings sheet closed, so the page itself
// is what gets photographed. These are dummy values for a local screenshot run.
const SEEDED_CONFIG = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-dummy-preview-only',
  model: 'gpt-image-2.5-sunburst',
};

const shots = [
  {name: '01-web-desktop', viewport: {width: 1440, height: 900}, isMobile: false},
  {name: '02-phone', viewport: {width: 390, height: 844}, isMobile: true, isSettingsOpen: false},
  {name: '03-phone-settings', viewport: {width: 390, height: 844}, isMobile: true, isSettingsOpen: true},
  {name: '04-web-desktop-img2img', viewport: {width: 1440, height: 900}, isMobile: false, mode: '图生图'},
];

for (const shot of shots) {
  const context = await browser.newContext({
    viewport: shot.viewport,
    deviceScaleFactor: shot.isMobile ? 2 : 1,
    isMobile: shot.isMobile,
    hasTouch: shot.isMobile,
  });
  await context.addInitScript(config => {
    localStorage.setItem('gpt-image2-mobile-config', JSON.stringify(config));
    localStorage.setItem('gpt-image2-mobile-history', '[]');
  }, SEEDED_CONFIG);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(BASE, {waitUntil: 'networkidle'});
  await page.waitForTimeout(600);

  if (shot.isSettingsOpen) {
    await page.getByRole('button', {name: '设置'}).click();
    await page.waitForTimeout(500);
  }
  if (shot.mode) {
    await page.getByRole('radio', {name: shot.mode, checked: false}).click();
    await page.waitForTimeout(400);
  }

  await page.screenshot({path: `${OUT}/${shot.name}.png`, fullPage: !shot.isMobile && !shot.isSettingsOpen});
  console.log(`wrote ${OUT}/${shot.name}.png`, errors.length ? `errors: ${errors.join(' | ')}` : 'no errors');
  await context.close();
}

await browser.close();