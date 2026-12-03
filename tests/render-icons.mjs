// One-off icon rasteriser: renders the SVG logos at exact pixel sizes
// with Chromium (no SVG rasteriser is installed on this VM).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const jobs = [
  ['logo.svg', 192, 'icons/icon-192.png'],
  ['logo.svg', 512, 'icons/icon-512.png'],
  ['logo-maskable.svg', 512, 'icons/icon-maskable-512.png'],
  ['logo-maskable.svg', 180, 'icons/apple-touch-icon.png'],
  ['logo.svg', 32, 'icons/favicon-32.png'],
];
const browser = await chromium.launch();
for (const [svg, size, out] of jobs) {
  const markup = readFileSync(new URL(`../${svg}`, import.meta.url), 'utf8');
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${markup}`);
  await page.screenshot({ path: new URL(`../${out}`, import.meta.url).pathname });
  await page.close();
  console.log('wrote', out, size);
}
await browser.close();
