import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

// Exercise the actual fixed function body, with no WebKit permissions,
// user browser, external page, network or host application.
const body = readFileSync(new URL("work_browser.js", import.meta.url), "utf8");

function fixture(html) {
  const {window} = new JSDOM(html, {
    url:"https://example.invalid/project",runScripts:"outside-only",
  });
  const {document}=window;
  window.HTMLElement.prototype.getClientRects=function(){return this.hidden?[]:[{}]};
  const exec=window.Function("request",body);
  const observe=(opts={})=>exec({name:"browser_observe",observation:"snapshot",...opts});
  const act=(name,element,extra={})=>exec({name,element,observation:"snapshot",deadline:Date.now()+5000,url:window.location.href,...extra});
  return {window,document,observe,act};
}

test("observe excludes unsupported links, hidden fields and disabled controls",()=>{
  const f = fixture('<a href="javascript:void(0)">bad</a><input placeholder="a" hidden><button aria-label="ok" disabled></button><a href="/task">go</a>');
  const result=JSON.parse(f.observe());
  assert.equal(result.controls.length,1);
  assert.equal(result.controls[0].href,"https://example.invalid/task");
});

test("text is data, not script, and a successful edit consumes its handle",()=>{
  const f = fixture('<textarea name="message"></textarea>');
  f.observe();
  const text='第一行\n\"</textarea><script>throw Error()</script>';
  assert.equal(f.act("browser_set_text",1,{text}),"verified");
  assert.equal(f.document.querySelector("textarea").value,text);
  assert.equal(f.act("browser_set_text",1,{text}),"stale");
});

test("typing after observation, element substitution, expiry and crossing targets stop actions",()=>{
  const f=fixture('<input name="message"><button aria-label="ok"></button>');
  const field=f.document.querySelector("input");
  const edit=(extra={})=>f.act("browser_set_text",1,{text:"reject",...extra});
  f.observe();field.value="manual";
  assert.equal(edit(),"stale");
  assert.equal(field.value,"manual");
  f.observe();assert.equal(edit({deadline:1}),"stale");
  f.observe();assert.equal(edit({observation:"different"}),"stale");
  f.observe();assert.equal(edit({url:"https://example.invalid/other"}),"stale");
  f.observe();field.replaceWith(field.cloneNode(true));
  assert.equal(edit(),"stale");
  assert.equal(f.document.querySelector("input").value,"manual");
});

test("protected inputs hand off and invalidate older observations",()=>{
  const f=fixture('<input name="message">');
  f.observe();
  f.document.body.insertAdjacentHTML("beforeend",'<input type="password">');
  assert.equal(f.act("browser_set_text",1,{text:"no"}),"takeover");
  assert.equal(f.observe(),"takeover");
  f.document.querySelector('[type="password"]').remove();
  assert.equal(f.act("browser_set_text",1,{text:"no"}),"stale");
});

test("button readback distinguishes a real toggle from an unverified action",()=>{
  const f=fixture('<button aria-label="expand"></button>');
  f.observe();
  assert.equal(f.act("browser_press",1),"unknown");
  const button=f.document.querySelector("button");
  button.onclick=()=>button.setAttribute("aria-expanded","true");
  f.observe();
  assert.equal(f.act("browser_press",1),"toggled");
  assert.equal(button.getAttribute("aria-expanded"),"true");
});

test("59 through 90 controls and long text can be paged or located by label",()=>{
  for (const total of [59,60,61,90]) {
    const f=fixture("<p>"+"文".repeat(3900)+"尾注</p>"+Array.from({length:total},(_,i)=>`<button aria-label="B${i+1}"></button>`).join(""));
    const one=JSON.parse(f.observe());
    assert.equal(one.controls.length, Math.min(60,total));
    assert.equal(one.truncated,true);
    const two=JSON.parse(f.observe({cursor:one.nextCursor,observation:"second"}));
    assert.equal(two.controls.length,Math.max(0,total-60));
    if(total>60)assert.equal(two.controls[0].label,"B61");
    assert.equal(two.truncated,false);
    assert.ok(two.excerpt.includes("尾注"));
    assert.equal(f.observe({cursor:one.nextCursor}),"stale");
    if(total>60)assert.equal(JSON.parse(f.observe({query:"B61"})).controls[0].label,"B61");
  }
});
test("moving a node invalidates a cursor and a press even if the label is unchanged",()=>{
  const f=fixture('<button aria-label="first"></button><button aria-label="second"></button>'+"文".repeat(4000));
  const reorder=()=>f.document.body.append(f.document.querySelector("button"));
  const page=JSON.parse(f.observe());
  reorder();
  assert.equal(f.observe({cursor:page.nextCursor}),"stale");
  f.observe(); reorder();
  assert.equal(f.act("browser_press",1),"stale");
});
