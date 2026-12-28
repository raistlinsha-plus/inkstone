// Convert only an attribute-free break inside a flowchart label. Never hand
// the tag to the renderer. The original text stays intact for copy and editing.
const lineBreak = /<br[ \t]*\/?>/gi;
const labels =
  /\[[^\[\]\r\n]*\]|\{[^{}\r\n]*\}|\((?:[^()\r\n]|\([^()\r\n]*\))*\)|\|[^|\r\n]*\|/g;

function flowchartLabel(token: string): string {
  // Ordinary SVG labels use the two characters \n. Mermaid's quoted
  // Markdown strings instead use a newline inside their backticks.
  const markdown = /^"\x60[^"\x60]*\x60"$/.test(token.slice(1, -1));
  const text = token.replace(lineBreak, markdown ? "\n" : "\\n");
  // In an unquoted label Mermaid treats ASCII parentheses as shape
  // delimiters. Keep the shape delimiters and any quotes already present.
  const label = text.slice(1, -1);
  if (!/[()]/.test(label) || /["\x60]/.test(label)) return text;
  const wrapped =
    (text.startsWith("[(") && text.endsWith(")]")) ||
    (text.startsWith("((") && text.endsWith("))")) ||
    (text.startsWith("([") && text.endsWith("])"));
  const inset = wrapped ? 2 : 1;
  const inner = text.slice(inset, -inset);
  if (!/[()]/.test(inner) || /[\[\]{}]/.test(inner)) return text;
  return text.slice(0, inset) + '"' + inner + '"' + text.slice(-inset);
}

type MermaidPreview =
  { source: string; problem: null } | { source: null; problem: string };

export function mermaidPreview(source: string): MermaidPreview {
  const reject = (problem: string): MermaidPreview => ({
    source: null,
    problem,
  });
  if (source.length > 50000)
    return reject("图表超过 50 KB，请缩小内容后预览。");
  if ((source.match(/[\[({]/g) ?? []).length > 200)
    return reject("图表结构超过保护上限，请缩小内容后预览。");
  const type = source.trim().split(/\s/)[0];
  const preview =
    type === "flowchart" || type === "graph"
      ? source.replace(labels, flowchartLabel)
      : source;
  // Check resource/callback boundaries on the original: inserting a literal
  // \n before "https" or "click" could otherwise hide the word boundary.
  const directive = /%%\{|^---\s*$|\bclick\s+|url\s*\(|@import|\bhttps?:\/\//im;
  if (
    directive.test(source) ||
    directive.test(preview) ||
    /<\/?[a-zA-Z]/.test(preview)
  )
    return reject("图表包含 HTML、外部资源、回调或配置指令，请移除后预览。");
  if (
    ![
      "flowchart",
      "graph",
      "sequenceDiagram",
      "classDiagram",
      "stateDiagram-v2",
      "mindmap",
      "erDiagram",
      "timeline",
    ].includes(type)
  )
    return reject(
      "本版预览支持流程图、时序图、类图、状态图、脑图、实体关系图和时间线。源码仍可编辑。",
    );
  const lines = source
    .split("\n")
    .filter((s) => s.trim() && !s.trim().startsWith("%%"));
  if (lines.length + (source.match(lineBreak)?.length ?? 0) > 201)
    return reject("图表超过 200 行保护上限，请精简后手动预览。");
  if (preview.length > 50000)
    return reject("图表超过 50 KB，请缩小内容后预览。");
  return { source: preview, problem: null };
}
