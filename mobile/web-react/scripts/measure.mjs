// Reports every element inside the generation column whose box crosses the
// column edges, with its layout style, so the bleeding container is named.
import {chromium} from 'playwright';

const BASE = process.env.PREVIEW_URL || 'http://127.0.0.1:8787';
const browser = await chromium.launch();
const context = await browser.newContext({viewport: {width: 1440, height: 900}});
const page = await context.newPage();
await page.goto(BASE, {waitUntil: 'networkidle'});
await page.waitForTimeout(400);

const report = await page.evaluate(() => {
  const column = document.querySelector('.studio-column');
  const left = column.getBoundingClientRect().left;
  const right = left + column.clientWidth;
  const spill = [];
  for (const el of column.querySelectorAll('*')) {
    const box = el.getBoundingClientRect();
    if (!box.width) continue;
    if (box.left < left - 0.5 || box.right > right + 0.5) {
      const style = getComputedStyle(el);
      spill.push({
        tag: el.tagName,
        cls: String(el.className || '').split(' ').slice(0, 2).join(' '),
        left: Math.round(box.left - left),
        right: Math.round(box.right - left),
        marginInline: `${style.marginInlineStart}/${style.marginInlineEnd}`,
        paddingInline: `${style.paddingInlineStart}/${style.paddingInlineEnd}`,
        overflowX: style.overflowX,
      });
    }
  }
  return {columnLeft: left, columnWidth: column.clientWidth, spill: spill.slice(0, 15)};
});

console.log(JSON.stringify(report, null, 2));
await browser.close();