// Called only in WKContentWorld.defaultClientWorld. The host provides a
// structured "request"; no part of a model reply is interpreted as JS.
// Hand over credential pages instead of trying to enter secrets.
if ([...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"],input[autocomplete^="cc-"]')]
    .some(node => node.getClientRects().length && getComputedStyle(node).visibility === "visible")) {
  delete globalThis.inkObservation;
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
const state = () => clean(document.body?.innerText, 3600);
if (request.name === "browser_observe") {
  const controls = [], refs = [];
  const nodes = document.querySelectorAll("a[href],button,input,textarea,[role=button]");
  for (let i = 0; i < Math.min(nodes.length, 1800) && controls.length < 60; i++) {
    const node = nodes[i], meta = item(node);
    if (!meta || meta.href.length > 1000 || meta.form?.length > 1000) continue;
    controls.push({element: controls.length+1, label:meta.label, action:meta.action,
      href:meta.href || undefined, form:meta.form, kind:meta.kind, value:clean(meta.value)});
    refs.push({node, signature:JSON.stringify(meta)});
  }
  globalThis.inkObservation = {refs, url:location.href, id:request.observation};
  return JSON.stringify({url:location.href, title:clean(document.title), observation:request.observation,
    excerpt:state(), controls});
}
const snap = globalThis.inkObservation;
delete globalThis.inkObservation;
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
