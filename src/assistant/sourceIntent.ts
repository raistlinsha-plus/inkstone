// A convenience preview only. Rust independently enforces the allow-list
// before any provider request, including retries and sidebar questions.
export function propertyLookup(question: string) {
  // Keep the same delimiters as Rust property_query, including empty commands.
  return /^(?:请\s*)?(?:查属性|\/property)(?:[\s:：]|$)/i.test(question.trim());
}

export function localLookup(question: string) {
  return propertyLookup(question) || /^(?:请\s*)?(?:精确查找|逐字查找|查原文|(?:exact search|grep)(?:[\s:：]|$))|^(?:更多原句|more matches) #/i.test(question.trim());
}

export function exclusionHint(question: string) {
  const compact = question.replace(/[\s\u200b-\u200d\ufeff]/g, "");
  if (!/[《「“"\x60]/.test(compact) && /不参考当前文档|不参考文档|不用参考文档|别用文档|不用文档|不看资料|不用资料|先不看文档/.test(compact)) return false;
  if (/(?:不要|请勿|(?<![分区识差特])别|禁止|不许|不得|无需|不需要|勿)(?!联网|上网|(?:使用|用|搜索|查)?(?:网页|网络|常识|外部|历史))[^。，,；;？?！!、]*[《「“"\x60]/u.test(compact)) return true;
  return /(?:不要|请勿|(?<![分区识差特])别|禁止|不许|不得|勿|不)(?:上传|发给|发送|转发|外发|外传|提交|分享|传输|传给|传送|交给|让模型|给模型|向模型|允许模型|看|读|使用|用|查阅|参考|引用|依据|根据|考虑|检索|选中|选取|包含|包括|打开|发送)(?!网页|网络|常识|外部|历史|展开|列|说明|解释|赘述|详细|重复)|(?:忽略|排除|跳过|剔除|去掉|除去|除了)|》(?:以外|之外|不要|除外)/.test(compact)
    || /\b(?:exclude|excluding|except|ignore|skip|omit|disregard|(?:do\s+not|don['’]t|never)\s+(?:use|read|include|reference|send|upload|share|cite|let))\s*(?=[《「“"'\x60]|(?:the\s+)?(?:document|file|note)\b)/i.test(question);
}

// Offer a user-confirmed edit only for a single unambiguous title. Never
// translate "remove the sole document" into an entire-space selection.
export function narrowSelection(question: string, selected: { id: string; title: string }[]) {
  if (selected.length < 2) return;
  const match = /^\s*(?:请\s*)?(?:(?:不要|勿|别|不)\s*(?:看|读取|读|使用|用|参考|引用)|忽略|排除|跳过)\s*《([^》]+)》\s*[，,。；;：:]\s*(.+)$/su.exec(question);
  if (!match || exclusionHint(match[2])) return;
  const normalize = (value: string) => value.trim().replace(/\.(?:md|markdown|txt|pdf|docx)$/i, "").normalize("NFKC").toLowerCase();
  const hits = selected.filter(doc => normalize(doc.title) === normalize(match[1]));
  if (hits.length === 1 && match[2].trim()) return { remove: hits[0], rest: match[2].trim() };
}
