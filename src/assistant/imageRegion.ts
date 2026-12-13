export interface ImageRegion {
  left: number;
  top: number;
  right: number;
  bottom: number;
  soften?: boolean;
  sendMask?: boolean;
  colorOnly?: boolean;
}

export function regionBounds(width: number, height: number, region: ImageRegion) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) ||
    width * height > 24_000_000 ||
    ![region.left, region.right, region.top, region.bottom].every(n => Number.isInteger(n) && n >= 0 && n <= 100) ||
    region.left >= region.right || region.top >= region.bottom)
    throw Error("invalid edit region");
  const x = Math.floor((region.left * width) / 100),
    y = Math.floor((region.top * height) / 100);
  const w = Math.ceil((region.right * width) / 100) - x,
    h = Math.ceil((region.bottom * height) / 100) - y;
  if (w <= 0 || h <= 0) throw Error("empty edit region");
  return { x, y, w, h };
}

// Only opaque fill and the transparent edit rectangle go into the mask.
// The selected reference remains the independently reviewed image part.
export async function selectionMask(source: string, region: ImageRegion) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const width = image.naturalWidth, height = image.naturalHeight;
  const { x, y, w, h } = regionBounds(width, height, region);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("image canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.clearRect(x, y, w, h);
  return canvas.toDataURL("image/png");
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
  const { x, y, w, h } = regionBounds(width, height, region);
  if (region.colorOnly) {
    if (w * h > 8_000_000) throw Error("edit region too large");
    const pixels = ctx.getImageData(x, y, w, h);
    const sample = document.createElement("canvas");
    sample.width = w;
    sample.height = h;
    const colors = sample.getContext("2d");
    if (!colors) throw Error("image canvas unavailable");
    colors.drawImage(edit, -x, -y, width, height);
    transferColor(pixels.data, colors.getImageData(0, 0, w, h).data);
    ctx.putImageData(pixels, x, y);
    return canvas.toDataURL("image/png");
  }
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

function chroma(p: Uint8ClampedArray, i: number) {
  return Math.max(p[i],p[i+1],p[i+2]) - Math.min(p[i],p[i+1],p[i+2]);
}
function hue(p: Uint8ClampedArray, i: number, c: number) {
  const r=p[i],g=p[i+1],b=p[i+2];
  const n=r>=g && r>=b ? (g-b)/c : g>=b ? 2+(b-r)/c : 4+(r-g)/c;
  return (n*60+360)%360;
}
const distance=(a:number,b:number)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));

// For flat artwork, borrow the dominant color change, never its shifted
// silhouette. Estimate a paired hue from overlapping pixels in the selection.
// Saturation weighting ignores grayscale noise and faded antialiased edges.
export function transferColor(before: Uint8ClampedArray, after: Uint8ClampedArray) {
  if (!before.length || before.length !== after.length || before.length % 4)
    throw Error("invalid image samples");
  const bins = new Map<number, {weight:number; count:number; sums:number[]}>();
  for (let i=0;i<before.length;i+=4) {
    if (before[i+3]<200 || after[i+3]<200) continue;
    const a=chroma(before,i), b=chroma(after,i);
    if (Math.min(a,b)<28) continue;
    const from=hue(before,i,a), to=hue(after,i,b);
    if(distance(from,to)<20) continue;
    const key=(Math.round(from/15)%24)*24 + Math.round(to/15)%24;
    let item=bins.get(key);
    if (!item) {
      item={weight:0,count:0,sums:[0,0,0,0,0,0]};
      bins.set(key,item);
    }
    const weight=a*b;
    item.weight+=weight;
    item.count++;
    for(let c=0;c<3;c++){
      item.sums[c]+=before[i+c]*weight;
      item.sums[3+c]+=after[i+c]*weight;
    }
  }
  const best=[...bins.values()].sort((a,b)=>b.weight-a.weight)[0];
  if (!best || best.count<Math.max(8,before.length/4*0.001)) throw Error("no reliable hue change");
  const pair=Uint8ClampedArray.from(best.sums, n=>n/best.weight);
  const saturation=chroma(pair,0), target=hue(pair,0,saturation);
  // A neighboring area can share the nominal hue but be a different
  // material. Keep near-neutral paper and distinct dark objects untouched.
  const peak=Math.max(pair[0],pair[1],pair[2]);
  for(let i=0;i<before.length;i+=4) {
    if (!before[i+3]) continue;
    const c=chroma(before,i);
    if(c<Math.max(20,saturation*0.10)) continue;
    const diff=distance(hue(before,i,c),target);
    const dark = peak-Math.max(before[i],before[i+1],before[i+2]);
    const lightness=Math.max(0,Math.min(1,(115-dark)/35));
    const factor=lightness*Math.max(0,Math.min(1,(18-diff)/9))*Math.min(1,c/saturation);
    for(let k=0;k<3;k++) before[i+k]+=factor*(pair[k+3]-pair[k]);
  }
}
