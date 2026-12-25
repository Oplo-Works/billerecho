import { existsSync } from "node:fs";
import { join } from "node:path";

export function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) {
    return process.env.CHROME;
  }
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe")
      : "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    process.env.HOME
      ? join(
          process.env.HOME,
          ".cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell",
        )
      : "",
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error("Could not find Chrome binary. Set CHROME env var to its path.");
  }
  return found;
}
