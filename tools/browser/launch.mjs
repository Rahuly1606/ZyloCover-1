import { chromium, firefox, webkit } from 'playwright';

export function launchBrowser() {
  const engine = process.env.BROWSER_ENGINE || 'chromium';
  const browsers = { chromium, firefox, webkit };
  if (!Object.hasOwn(browsers, engine)) throw new Error('Unsupported browser engine');
  return browsers[engine].launch({ headless: true });
}
