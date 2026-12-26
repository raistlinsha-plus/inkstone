import { useRef, useEffect, useState, type PointerEvent } from "react";
import { translate as t } from "../i18n";
import type { ImageRegion } from "./imageRegion";

export default function ImageRegionEditor({url, value, disabled, change, onInvalid}: {
  onInvalid?: (value:boolean)=>void;
  url:string; value:ImageRegion | null; disabled:boolean; change:(area:ImageRegion | null)=>void;
}) {
  type Edge = "left" | "right" | "top" | "bottom";
  const [raw, setRaw] = useState<Partial<Record<Edge, string>>>({});
  const reset = () => { setRaw({}); onInvalid?.(false); };
  useEffect(() => {
    setRaw({});
    onInvalid?.(false);
    return () => onInvalid?.(false);
  }, [url, onInvalid]);
  const start = useRef<{x:number; y:number; id:number} | null>(null);
  const point = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const percent = (n:number) => Math.round(Math.max(0, Math.min(100, n * 100)));
    return { x: percent((event.clientX - rect.left) / rect.width), y: percent((event.clientY - rect.top) / rect.height) };
  };
  const fields = [
    ["left", t("左边界", "Left edge")], ["right", t("右边界", "Right edge")],
    ["top", t("上边界", "Top edge")], ["bottom", t("下边界", "Bottom edge")],
  ] as const;
  return <fieldset className="image-region" disabled={disabled}>
    <label><input type="checkbox" checked={!!value} onChange={e=>{reset(); change(e.target.checked ? {left:25,top:25,right:75,bottom:75} : null);}}/>
      {t("只替换框选区域", "Replace only the selected area")}</label>
    {value && <>
      <small>{t("拖动选择要替换的部分。整张参考图会发给模型，框外保留本次参考图的像素。", "Drag to select the area. The model receives the full reference. Pixels outside the box come from this reference.")}</small>
      <div className="image-region-surface" onPointerDown={e=>{
        if(disabled || !e.isPrimary || e.button!==0) return;
        start.current={...point(e),id:e.pointerId}; e.currentTarget.setPointerCapture(e.pointerId);
      }} onPointerMove={e=>{
        const a=start.current;
        if(disabled || !a || a.id!==e.pointerId) return;
        const b=point(e);
        if (b.x!==a.x && b.y!==a.y) { reset(); change({
          ...value, left:Math.min(a.x,b.x), right:Math.max(a.x,b.x), top:Math.min(a.y,b.y), bottom:Math.max(a.y,b.y)
        }); }
      }} onPointerUp={()=>{start.current=null;}} onLostPointerCapture={()=>{start.current=null;}}>
        <img alt={t("框选参考图", "Select an area in the reference")} src={url} draggable={false}/>
        <span style={{left:value.left+"%",top:value.top+"%",width:value.right-value.left+"%",height:value.bottom-value.top+"%"}}/>
      </div>
      <label><input type="checkbox" checked={!!value.sendMask} onChange={e=>change({...value,sendMask:e.target.checked})}/>
        {t("同时发送区域遮罩（服务需支持 mask）","Send a mask too (requires service support)")}</label>
      <small>{value.sendMask
        ? t("服务将收到整张参考图与透明遮罩。返回后仍在本机保留框外原图，不支持时不会自动重发。","The service receives the whole reference and a transparent mask. Inkstone keeps the surrounding pixels locally. Unsupported requests are not retried.")
        : t("仅在本机合成选区。请在修改要求中说明要改的位置。","Local compositing only. Describe where the change belongs in your instructions.")}</small>
      <label><input type="checkbox" checked={value.soften !== false} onChange={e=>change({...value,soften:e.target.checked})}/>
        {t("柔化框内边缘","Blend the inside edge")}</label>
      <div className="image-region-fields">{fields.map(([field,label])=><label key={field}>{label} %
        <input type="number" min={0} max={100} value={raw[field] ?? value[field]}
          aria-invalid={raw[field] !== undefined} onChange={e=>{
            const values = {...raw, [field]:e.target.value};
            const next = {...value};
            let valid = true;
            for (const [key] of fields) {
              const text = values[key] ?? String(value[key]);
              if (!/^\d{1,3}$/.test(text) || Number(text) > 100) valid = false;
              next[key] = Number(text);
            }
            if (valid && next.left < next.right && next.top < next.bottom) {
              reset();
              change(next);
            } else { setRaw(values); onInvalid?.(true); }
          }}/></label>)}</div>
      {Object.keys(raw).length > 0 && <small role="alert">{t("请输入 0–100 的整数。左边界须小于右边界，上边界须小于下边界。","Enter whole percentages from 0 to 100. Left must precede right, and top must precede bottom.")}</small>}
    </>}
  </fieldset>;
}
