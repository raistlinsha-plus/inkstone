import {expect,it} from "vitest";
import {regionBounds,transferColor} from "./imageRegion";

it("uses the same outward rounding for masks and local blending and rejects invalid regions",()=>{
  expect(regionBounds(101,53,{top:25,bottom:75,left:25,right:75})).toEqual({x:25,y:13,w:51,h:27});
  for (const left of [NaN,-1,0.5,89,91,105]) {
    expect(()=>regionBounds(100,100,{top:12,bottom:99,left,right:89})).toThrow();
  }
});

it("transfers the changed hue without shifting the original silhouette, neutral background, neighboring object or alpha",()=>{
  const yellow=[245,189,42,255],coral=[247,101,67,255],paper=[245,239,233,255],ochre=[120,83,39,255];
  const before=Uint8ClampedArray.from([paper, ...Array(25).fill(yellow),ochre, paper,[...yellow.slice(0,3),0]].flat());
  const after=Uint8ClampedArray.from([coral, ...Array(24).fill(coral),paper,ochre,paper,paper].flat());
  transferColor(before,after);
  expect([...before]).toEqual([paper,...Array(25).fill(coral),ochre,paper,[...yellow.slice(0,3),0]].flat());
});

it("declines recoloring when the provider produced no reliable color change",()=>{
  const one=Uint8ClampedArray.from(Array(25).fill([90,45,10,255]).flat());
  const saved=one.slice();
  expect(()=>transferColor(one,saved)).toThrow();
  expect(one).toEqual(saved);
});
