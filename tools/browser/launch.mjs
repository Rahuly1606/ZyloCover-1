import { chromium } from 'playwright';

// Uses Playwright's version-matched Chromium headless shell, not a system browser.
export function launchBrowser() {
  return chromium.launch({headless:true});
}
