// Called only in WKContentWorld.defaultClientWorld. The host provides a
// structured "request"; no part of a model reply is interpreted as JS.
// Hand over credential pages instead of trying to enter secrets.
const previous = globalThis.inkObservation;
delete globalThis.inkObservation;
const changed = previous && (previous.changed || previous.watch.takeRecords().length);
previous?.watch.disconnect();
if ([...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"]')]
    .some(node => node.getClientRects().length && getComputedStyle(node).visibility === "visible")) {
  return "takeover";
}
const isText = (node) =>
  node.matches("textarea, input") &&
  ["textarea", "text", "search", "url"].includes(node.type) &&
  !node.readOnly &&
  !/pass|secret|token|credit|otp|one.time|密码|验证码/i.test(
    [node.id, node.name, node.placeholder, node.autocomplete, node.ariaLabel].join(" "),
  );
const clean = (s, n = 160) =>
  String(s || "").replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0,n);
function item(node) {
  if (!node.isConnected || node.ownerDocument !== document ||
      node.matches(":disabled,[aria-disabled=true]") ||
      node.closest("[hidden],[aria-hidden=true],[inert]") ||
      !node.getClientRects().length) return null;
  const style = getComputedStyle(node);
  if (style.visibility !== "visible" || style.opacity === "0" ||
      style.pointerEvents === "none") return null;
  const edit = isText(node);
  const href = node.matches("a[href]") ? node.href : "";
  if (href && !/^https:\/\//i.test(href)) return null;
  if (node.matches("a[href]") && (node.download || node.target === "_blank" || node.username || node.password)) return null;
  if (!edit && !node.matches("a[href],button,input[type=button],input[type=submit],[role=button]")) return null;
  const label = clean(node.getAttribute("aria-label") || node.innerText ||
    node.placeholder || node.title || node.labels?.[0]?.innerText ||
    node.name || (!edit && node.value));
  if (!label && !href) return null;
  if (node.form && !/^https:\/\//i.test(node.form.action)) return null;
  if (edit && node.value.length > 4000) return null;
  return {
    action: edit ? "set_text" : "press",
    label, href, value: edit ? node.value : undefined,
    kind: node.type || node.localName,
    form: node.form?.action, method: node.form?.method,
  };
}
const state = () => clean(document.body?.innerText ?? document.body?.textContent, 3600);
if (request.name === "browser_observe") {
  const prior = request.cursor ? previous : null;
  if (request.cursor && (!prior || changed || prior.id !== request.cursor ||
      prior.url !== location.href || !prior.more || request.query)) return "stale";
  const query = prior?.query || clean(request.query, 80).toLowerCase();
  const controls = [], refs = [];
  const nodes = document.querySelectorAll("a[href],button,input,textarea,[role=button]");
  const nodeStart = prior?.nodeOffset || 0;
  let nodeOffset = nodeStart;
  for (; nodeOffset < Math.min(nodes.length, nodeStart + 1800) && controls.length < 60; nodeOffset++) {
    const node = nodes[nodeOffset], meta = item(node);
    if (!meta || meta.href.length > 1000 || meta.form?.length > 1000) continue;
    if (query && !meta.label.toLowerCase().includes(query)) continue;
    controls.push({element: controls.length+1, label:meta.label, action:meta.action,
      href:meta.href || undefined, form:meta.form, kind:meta.kind, value:clean(meta.value)});
    refs.push({node, signature:JSON.stringify(meta)});
  }
  // Keep cursor state in the isolated client world. The caller cannot choose
  // an arbitrary DOM index or revive references from another page.
  const body = document.body?.innerText ?? document.body?.textContent ?? "";
  const start = prior?.textOffset ?? (query ? Math.max(0,body.toLowerCase().indexOf(query)-400) : 0);
  let textOffset = Math.min(body.length,start+3600);
  if (textOffset<body.length && /[\uD800-\uDBFF]/.test(body[textOffset-1])) textOffset--;
  const more = nodeOffset<nodes.length || textOffset<body.length;
  const snapshot = {refs, url:location.href, id:request.observation, more, query, nodeOffset, textOffset};
  snapshot.watch = new MutationObserver(()=>{snapshot.changed=true; snapshot.watch.disconnect();});
  snapshot.watch.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
  globalThis.inkObservation = snapshot;
  return JSON.stringify({url:location.href, title:clean(document.title), observation:request.observation,
    excerpt:body.slice(start,textOffset), controls, truncated:more, nextCursor:more?request.observation:null,
    range:{nodeStart,nodeOffset,textStart:start,textOffset}});
}
if (changed) return "stale";
const snap=previous;
const target = snap?.refs[request.element-1];
if (!target || snap.url !== location.href || snap.id !== request.observation ||
    request.url !== location.href || Date.now() > request.deadline)
  return "stale";
const node = target.node;
const meta = item(node);
if (!meta || JSON.stringify(meta) !== target.signature ||
    request.name !== "browser_" + meta.action) return "stale";
if (meta.action === "set_text") {
  node.value = request.text;
  node.dispatchEvent(new Event("input",{bubbles:true}));
  node.dispatchEvent(new Event("change",{bubbles:true}));
  return node.isConnected && node.value === request.text ? "verified" : "unknown";
}
const before = state(), expanded = node.getAttribute("aria-expanded"), pressed = node.getAttribute("aria-pressed");
node.click();
return node.isConnected && (node.getAttribute("aria-expanded") !== expanded ||
  node.getAttribute("aria-pressed") !== pressed) ? "toggled" :
  state() !== before ? "changed" : "unknown";
