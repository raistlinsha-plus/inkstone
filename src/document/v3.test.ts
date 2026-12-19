// @vitest-environment jsdom
import { expect,it } from "vitest";
import {combine,differences} from "./reconcile";
import {blankBoard,newCard,encode,decode,describe} from "../board/board";
import {visibleBoard,rememberBoard,restoreBoard} from "../board/boardView";
import {routeLink} from "../board/geometry";
it("keeps both independent changes, withholds conflicts and preserves original mixed endings",()=>{
 const original="A\n标题\r\nB\n保留\nC",draft="AA\n标题\r\nB\n保留\nCC",disk="A\n标题\r\nBB\n保留\nCCC";
 const changes=differences(original,draft,disk);
 expect(()=>combine(changes,{})).toThrow();
 expect(combine(changes,{2:"draft"})).toBe("AA\n标题\r\nBB\n保留\nCC");
 expect(combine(changes,{2:"disk"})).toBe("AA\n标题\r\nBB\n保留\nCCC");
 expect(()=>combine(differences(undefined,draft,disk),{})).toThrow();
});
it("does not expose folded cards, roundtrips and validates saved view IDs",()=>{
 const cards=Array.from({length:300},(_,i)=>({...newCard("text",{x:i*300,y:0},i===0?"private":"public"),x:i*300,y:0,w:120,h:80}));
 const frame={...newCard("frame",{x:0,y:0},"folded"),collapsed:true,locked:true,x:-10,y:-10,w:150,h:110};
 const link={id:"bend",from:cards[0].id,to:cards[1].id,text:"hidden",bend:{x:20,y:100}};
 const board={...blankBoard("Test"),cards:[frame,...cards],links:[link]};
 const saved=decode(encode(board))!.board;
 expect(saved.cards[0].collapsed).toBe(true);
 expect(saved.links[0].bend).toEqual(link.bend);
 const visible=visibleBoard(saved);
 expect(visible.cards).toHaveLength(300);
 expect(visible.links).toHaveLength(0);
 expect(describe(visible,[frame.id])).not.toContain("private");
 const view={x:3,y:5,z:1.5};
 rememberBoard("space/doc",view,[cards[1].id],visible);
 expect(restoreBoard("space/doc",visible)?.view).toEqual(view);
 expect(restoreBoard("space/doc",{...visible,cards:[frame]})).toBeUndefined();
 expect(restoreBoard("other/doc",visible)).toBeUndefined();
 const route=routeLink(cards[0],cards[1],link);
 expect(route.middle).toEqual({x:230,y:140});
});
