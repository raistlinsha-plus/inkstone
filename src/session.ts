export type EditOrigin = "source" | "visual" | "structure";
interface Step {
  start:number;
  before: string;
  after: string;
  origin: EditOrigin;
  time: number;
}
// Long notes retain changed spans rather than two entire files per undo step.
function spliceStep(text:string,step:Step,back:boolean){
  const value=back ? step.before:step.after;
  const remove=back?step.after.length:step.before.length;
  return text.slice(0,step.start)+value+text.slice(step.start+remove);
}
function delta(before:string,after:string,origin:EditOrigin,time:number):Step{
  let start=0,tail=0;
  if(Math.max(before.length,after.length)>300000){
    const common=Math.min(before.length,after.length);
    while(start+4096<=common && before.slice(start,start+4096)===after.slice(start,start+4096))start+=4096;
    while(start<common&&before[start]===after[start])start++;
    while(tail+4096<=common-start && before.slice(before.length-tail-4096,before.length-tail)===after.slice(after.length-tail-4096,after.length-tail))tail+=4096;
    while(tail<common-start&&before[before.length-1-tail]===after[after.length-1-tail])tail++;
  }
  return {start,before:before.slice(start,before.length-tail),after:after.slice(start,after.length-tail),origin,time}
}
/** One text history across source, visual, JSON and outline views. */
export class DocumentSession {
  content: string;
  revision = 0;
  selection = 0;
  selectionAnchor?: number;
  scrollTop = 0;
  positionMode: "source" | "visual" = "source";
  visualSelection = 1;
  visualAnchor?: number;
  visualScrollTop = 0;
  private steps: Step[] = [];
  private cursor = 0;
  constructor(content: string) {
    this.content = content;
  }
  commit(
    next: string,
    origin: EditOrigin = "structure",
    now = Date.now(),
  ): boolean {
    if (next === this.content) return false;
    const before = this.content;
    this.steps.splice(this.cursor);
    const last = this.steps.at(-1);
    if (
      origin !== "structure" &&
      last?.origin === origin &&
      now - last.time < 650
    ) {
      this.steps[this.steps.length-1] = delta(spliceStep(before,last,true),next,origin,now);
    } else {
      this.steps.push(delta(before,next,origin,now));
    }
    while (
      this.steps.length > 80 ||
      (this.steps.length > 1 &&
        this.steps.reduce((n, s) => n + s.before.length + s.after.length, 0) >
          16_000_000)
    )
      this.steps.shift();
    this.cursor = this.steps.length;
    this.content = next;
    this.revision++;
    return true;
  }
  apply(base: string, next: string) {
    if (base !== this.content)
      throw new Error("文档已变化，请刷新预览后重试，未写入过期修改。");
    return this.commit(next, "structure");
  }
  get canUndo() {
    return this.cursor > 0;
  }
  get canRedo() {
    return this.cursor < this.steps.length;
  }
  undo() {
    if (this.cursor === 0) return false;
    this.content = spliceStep(this.content,this.steps[--this.cursor],true);
    this.revision++;
    return true;
  }
  redo() {
    if (this.cursor >= this.steps.length) return false;
    this.content = spliceStep(this.content,this.steps[this.cursor++],false);
    this.revision++;
    return true;
  }
}
export function replaceRange(
  source: string,
  base: string,
  from: number,
  to: number,
  value: string,
) {
  if (source.slice(from, to) !== base)
    throw new Error("源码区间已变化，请重新打开该块。");
  return source.slice(0, from) + value + source.slice(to);
}
export type DocumentKind = "markdown" | "json" | "mermaid" | "text";
export function documentKind(path: string): DocumentKind {
  if (/\.json$/i.test(path)) return "json";
  if (/\.mmd$/i.test(path)) return "mermaid";
  if (/\.txt$/i.test(path)) return "text";
  return "markdown";
}
