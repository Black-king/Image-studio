// Measures the desktop layout at the user's window width so the redesign works
// from numbers: how wide the main column is, where the panel sits, how much
// space is dead, and how tall each control renders.
import {chromium} from 'playwright';

const BASE = process.env.PREVIEW_URL || 'http://127.0.0.1:8787';
const widths = [1920, 1440, 1100];

const browser = await chromium.launch();
for (const width of widths) {
  const context = await browser.newContext({viewport: {width, height: 900}});
  await context.addInitScript(() => {
    localStorage.setItem(
      'gpt-image2-mobile-config',
      JSON.stringify({baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test', model: 'gpt-image-2.5-sunburst'}),
    );
  });
  const page = await context.newPage();
  await page.goto(BASE, {waitUntil: 'networkidle'});
  await page.waitForTimeout(400);

  const info = await page.evaluate(() => {
    const box = selector => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height)};
    };
    const buttons = [...document.querySelectorAll('.studio-column button')].slice(0, 4).map(b => {
      const r = b.getBoundingClientRect();
      return {text: b.textContent.trim().slice(0, 6), w: Math.round(r.width), h: Math.round(r.height)};
    });
    return {
      viewport: window.innerWidth,
      root: box('#root'),
      header: box('header') || box('[role="banner"]'),
      column: box('.studio-column'),
      content: box('.studio-column') && document.querySelector('.studio-column').firstElementChild
        ? (() => {
            const r = document.querySelector('.studio-column').firstElementChild.getBoundingClientRect();
            return {left: Math.round(r.left), width: Math.round(r.width)};
          })()
        : null,
      panel: box('[role="complementary"]'),
      textarea: box('textarea'),
      buttons,
    };
  });
  console.log(`--- ${width}px`, JSON.stringify(info));
  await context.close();
}
await browser.close();