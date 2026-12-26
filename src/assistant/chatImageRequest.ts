/** Explicit image commands open a preview. The composer never sends pixels on its own. */
export function chatImageRequest(text: string): {edit: boolean; prompt: string} | undefined {
  const value = text.trim();
  const edit = /^(?:\/(?:改图|edit-image)(?=[\s：:]|$)|(?:请)?(?:沿用|接着改|修改)(?:上一张图|上张图|刚才那张图))\s*[：:，,]?\s*/i;
  const create = /^(?:\/(?:画图|生图|image)(?=[\s：:]|$)|(?:请)?(?:帮我|给我)?(?:画一张|生成一张(?:配图|插图|图片|海报)))\s*[：:，,]?\s*/i;
  if (edit.test(value)) return {edit:true, prompt:value.replace(edit, "")};
  // Keep requests for structured diagrams in the text conversation.
  // An explicit slash command still takes precedence for illustrations.
  if (/^(?:请)?(?:帮我|给我)?画一张/.test(value) &&
      /(?:mermaid|流程图|时序图|类图|状态图|思维导图|脑图|flowchart|sequence diagram)/i.test(value)) return;
  if (create.test(value)) return {edit:false, prompt:value.replace(create, "")};
}
