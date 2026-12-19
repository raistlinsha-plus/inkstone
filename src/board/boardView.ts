import {contains, type Board,type Point} from "./board";

export function visibleBoard(input:Board){
 const folded=input.cards.filter(c=>c.kind==="frame"&&c.collapsed);
 if(!folded.length)return input;
 const cards=input.cards.filter(c=>!folded.some(f=>f!==c&&contains(f,c)&&(f.w>c.w||f.h>c.h)));
 const ids=new Set(cards.map(c=>c.id));
 return {...input,cards,links:input.links.filter(l=>ids.has(l.from)&&ids.has(l.to))};
}
type Camera=Point&{z:number};
const prefix="inkstone:board-view:v1:";
export function restoreBoard(key:string,board:Board){
 try{
   const data=JSON.parse(localStorage.getItem(prefix+key)??"null");
   if(!data?.view||!Array.isArray(data.selection))return;
   const {x,y,z}=data.view;
   const ids=new Set([...board.cards,...board.links].map(c=>c.id));
   if(![x,y,z].every(Number.isFinite)||Math.abs(x)>1e8||Math.abs(y)>1e8||z<0.08||z>3||
     !ids.has(data.anchor)||!data.selection.every((k:string)=>ids.has(k)))return;
   return {view:{x,y,z},selection:data.selection as string[]};
 }catch{return}
}
export function rememberBoard(key:string,view:Camera,selection:string[],board:Board){
 try{
  if(!board.cards.length){localStorage.removeItem(prefix+key);return}
  const ids=new Set([...board.cards,...board.links].map(c=>c.id));
  localStorage.setItem(prefix+key,JSON.stringify({view,selection:selection.filter(id=>ids.has(id)),anchor:board.cards[0].id}));
 }catch{/* Optional position, never retain board content. */}
}
