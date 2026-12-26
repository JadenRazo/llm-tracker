import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the first rule with exactly this selector. */
const rule = (sheet: string, selector: string) => {
  const found = sheet.match(new RegExp(`(?:^|[}\\n])\\s*${selector.replace(/[.:\-]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
  assert.ok(found, `no rule for ${selector}`);
  return found[1];
};
const luminance = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const contrast = (a: string, b: string) => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + .05) / (low + .05); };

test("a drag across the season drawing cannot leave its names in bright selection boxes", () => {
  const plot = rule(css("src/components/season/season.css"), ".season-plot");
  assert.match(plot, /(?:^|[;\s])user-select:\s*none/);
  assert.match(plot, /-webkit-user-select:\s*none/);
});

test("selected text stays dark on every page and can be read", () => {
  const [, back, ink] = rule(css("src/app/globals.css"), "::selection").match(/background:\s*(#[0-9a-f]{6});\s*color:\s*(#[0-9a-f]{6})/)!;
  assert.ok(luminance(back) < .15, `the selection box ${back} is bright`);
  assert.ok(contrast(back, ink) >= 4.5, `${ink} on ${back} is ${contrast(back, ink).toFixed(2)}`);
});
