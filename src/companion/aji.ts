// The AppKit panel uses this exact palette and pixel grid. Compact each run
// into a single SVG path segment, once, when the companion module is loaded.
import pixels from "../../src-tauri/native/aji.h?raw";
const palette = Array.from(
  pixels.matchAll(/0x([a-f\d]{6})/gi),
  (m) => "#" + m[1],
);
const rows = Array.from(pixels.matchAll(/"([.0-7]{18})"/g), (m) => m[1]);
export const ajiPaths = palette.map((fill, n) => {
  let d = "";
  rows.forEach((row, y) => {
    for (const found of row.matchAll(new RegExp(String(n) + "+", "g"))) {
      d +=
        "M" +
        found.index +
        " " +
        y +
        "h" +
        found[0].length +
        "v1h-" +
        found[0].length +
        "z";
    }
  });
  return { d, fill };
});
export function ajiArt(stage: number) {
  const rain =
    stage === 1
      ? '<path fill="#70c7aa" d="M8 6h2v4H8zM42 14h2v4h-2zM47 7h2v4h-2z"/>'
      : stage === 2
        ? '<path fill="#fff5d1" d="M32 5h3V3h6V1h6v2h4v2h3v2H32zM3 13h3v-2h4V9h4v2h5v2h2v2H3z"/>'
        : "";
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 46" shape-rendering="crispEdges"><rect width="56" height="46" fill="' +
    ["#ecf3e8", "#d7e7e2", "#d6e8ef"][stage] +
    '"/>' +
    rain +
    '<path fill="#a5c6bd" d="M8 39h40v2H8zM14 42h26v1H14z"/><g transform="translate(9 9) scale(2)">' +
    ajiPaths
      .map(({ d, fill }) => '<path fill="' + fill + '" d="' + d + '"/>')
      .join("") +
    "</g></svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}
