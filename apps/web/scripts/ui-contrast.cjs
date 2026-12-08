const assert = require("node:assert/strict");

async function assertTextContrast(locator, label) {
  const colors = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return { foreground: style.color, background: style.backgroundColor };
  });
  function luminance(color) {
    const components = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    assert.equal(components?.length, 3, `${label}: nierozpoznany kolor ${color}`);
    const linear = components.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }
  assert(!colors.background.startsWith("rgba(") || !colors.background.endsWith(", 0)"), `${label}: tło musi być nieprzezroczyste`);
  const values = [luminance(colors.foreground), luminance(colors.background)].sort((a, b) => b - a);
  const ratio = (values[0] + 0.05) / (values[1] + 0.05);
  assert(ratio >= 4.5, `${label}: kontrast ${ratio.toFixed(2)}:1 jest poniżej 4,5:1`);
}

module.exports = { assertTextContrast };
