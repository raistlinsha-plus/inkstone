export interface ImageRegion {
  left: number;
  top: number;
  right: number;
  bottom: number;
  soften?: boolean;
}

export async function retainImageSurroundings(
  original: string,
  generated: string,
  region: ImageRegion,
) {
  async function decode(url: string) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  }
  const [source, edit] = await Promise.all([
    decode(original),
    decode(generated),
  ]);
  const width = source.naturalWidth,
    height = source.naturalHeight;
  if (
    !width ||
    !height ||
    width * height > 24_000_000 ||
    Math.abs(edit.naturalWidth / edit.naturalHeight / (width / height) - 1) >
      0.01
  ) {
    throw Error("incompatible image size");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("image canvas unavailable");
  ctx.drawImage(source, 0, 0);
  const x = Math.floor((region.left * width) / 100),
    y = Math.floor((region.top * height) / 100);
  const w = Math.ceil((region.right * width) / 100) - x,
    h = Math.ceil((region.bottom * height) / 100) - y;
  if (w <= 0 || h <= 0) throw Error("empty edit region");
  // Preserve a narrow band of the original before replacing the rectangle.
  // Four non-overlapping strips keep memory bounded even on a large scan.
  const fade =
    region.soften === false ? 0 : Math.min(12, Math.floor(Math.min(w, h) / 16));
  const top = y > 0 ? fade : 0,
    bottom = y + h < height ? fade : 0;
  const left = x > 0 ? fade : 0,
    right = x + w < width ? fade : 0;
  const strips = [
    [x, y, w, top],
    [x, y + h - bottom, w, bottom],
    [x, y + top, left, h - top - bottom],
    [x + w - right, y + top, right, h - top - bottom],
  ]
    .filter(([, , sw, sh]) => sw > 0 && sh > 0)
    .map(([sx, sy, sw, sh]) => ({
      sx,
      sy,
      sw,
      sh,
      original: ctx.getImageData(sx, sy, sw, sh).data,
    }));
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.clearRect(x, y, w, h);
  ctx.drawImage(edit, 0, 0, width, height);
  for (const { sx, sy, sw, sh, original: before } of strips) {
    const pixels = ctx.getImageData(sx, sy, sw, sh);
    const after = pixels.data;
    for (let i = 0; i < after.length; i += 4) {
      const px = sx + ((i / 4) % sw),
        py = sy + Math.floor(i / 4 / sw);
      const distance = Math.min(
        fade,
        left ? px - x : fade,
        right ? x + w - 1 - px : fade,
        top ? py - y : fade,
        bottom ? y + h - 1 - py : fade,
      );
      const weight = distance / fade;
      const a = after[i + 3] * weight,
        b = before[i + 3] * (1 - weight);
      for (let ch = 0; ch < 3; ch++)
        after[i + ch] =
          a + b ? (after[i + ch] * a + before[i + ch] * b) / (a + b) : 0;
      after[i + 3] = a + b;
    }
    ctx.putImageData(pixels, sx, sy);
  }
  return canvas.toDataURL("image/png");
}
