// Keep original line endings. Shared, unique, ordered lines delimit safe choices.
// Repeated or reordered lines stay together when their identity is ambiguous.
export type Change = {base?:string; draft:string; disk:string; line:number};
export type Piece = string | Change;
export type Side = "draft" | "disk";
export function differences(base:string|undefined,draft:string,disk:string):Piece[]{
 if(draft===disk)return [draft];
 if(base===undefined||Math.max(base.length,draft.length,disk.length)>1_500_000)return [{base,draft,disk,line:1}];
 function split(value:string){
   const result:string[]=[];
   for(let start=0;start<value.length;){
     const end=value.indexOf("\n",start);
     result.push(value.slice(start,end<0?value.length:end+1));
     if(result.length>40000)return;
     start=end<0?value.length:end+1;
   }
   return result;
 }
 const a=split(base), b=split(draft), c=split(disk);
 if(!a||!b||!c)return [{base,draft,disk,line:1}];
 const index=(lines:string[])=>{
   const cache=new Map<string,number>();
   lines.forEach((line,i)=>cache.set(line,cache.has(line)?-1:i));
   return cache;
 };
 const ai=index(a),bi=index(b),ci=index(c);
 const pieces:Piece[]=[];
 let x=0,y=0,z=0;
 function emit(i:number,j:number,k:number){
   const local=b!.slice(y,j).join(""), remote=c!.slice(z,k).join("");
   if(local!==remote)pieces.push({line:x+1,base:a!.slice(x,i).join(""),draft:local,disk:remote});
   else if(local)pieces.push(local);
   if(i<a!.length)pieces.push(a![i]);
   x=i+1;y=j+1;z=k+1;
 }
 for(let i=0;i<a.length;i++){
   const row=a[i];if(ai.get(row)!==i)continue;
   const j=bi.get(row)??-1,k=ci.get(row)??-1;
   if(j>=y&&k>=z)emit(i,j,k);
 }
 emit(a.length,b.length,c.length);
 return pieces;
}
export function suggested(c:Change):Side|undefined{
 return c.base===c.draft?"disk":c.base===c.disk?"draft":undefined;
}
export function combine(parts:Piece[], choices:Record<number,Side>){
 let i=0;
 return parts.map(p=>{
   if(typeof p==="string")return p;
   const selected=choices[i++]??suggested(p);
   if(!selected)throw Error("Missing merge choice");
   return p[selected];
 }).join("");
}
