/** Match a retained source link in its own managed note. Other links use normal navigation. */
export function officeImportLink(notePath: string, target: string) {
  const note = /^documents\/([^/]+)\/[^/]+$/.exec(notePath);
  if (!note) return;
  const prefix = `documents/${note[1]}/`;
  if (!target.startsWith(prefix)) return;
  const relative = target.slice(prefix.length);
  if (/^assets\/inkstone-source-[a-f0-9]{64}\.(pdf|docx)$/i.test(relative)) {
    return { documentId: note[1], relative };
  }
}
