import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../turnstile-guard.js", import.meta.url), "utf8");
const CRM = "https://webturbo-crm-api-964927461432.southamerica-east1.run.app/api/v1/public/site-pre-sales";

function load({ turnstile = true } = {}) {
  const calls = [];
  const head = { appendChild(node) { head.script = node; } };
  const body = { appendChild() {} };
  const window = {
    fetch: async (input, init) => { calls.push({ input, init }); return { ok: true }; },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 30))
  };
  const document = {
    head, body, documentElement: head,
    createElement: () => ({ style: {} }),
    addEventListener() {}
  };
  const resets = [];
  let callback;
  if (turnstile) {
    window.turnstile = {
      render(_box, options) { callback = options.callback; assert.equal(options.sitekey, "0x4AAAAAAGl0FCTUGgmL_Nah"); return "w1"; },
      reset(id) { resets.push(id); }
    };
  }
  const context = { window, document, setTimeout: window.setTimeout, Promise, JSON, Object, String, Array, Date };
  vm.runInNewContext(source, context);
  if (turnstile) window.__wtTurnstileOnload();
  return { window, calls, resets, solve: (value) => callback(value), head };
}

test("carrega a API do Turnstile em modo explícito", () => {
  const { head } = load();
  assert.match(head.script.src, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit/);
});

test("acrescenta o token ao POST de pré-venda e reinicia o widget", async () => {
  const page = load();
  page.solve("tok-1");
  await page.window.fetch(CRM, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nomeCliente: "A" }) });
  assert.equal(page.calls.length, 1);
  assert.deepEqual(JSON.parse(page.calls[0].init.body), { nomeCliente: "A", turnstileToken: "tok-1" });
  assert.deepEqual(page.resets, ["w1"]);
});

test("token é de uso único: o segundo envio espera um novo", async () => {
  const page = load();
  page.solve("tok-1");
  await page.window.fetch(CRM, { method: "POST", body: "{}" });
  const second = page.window.fetch(CRM, { method: "POST", body: "{}" });
  page.solve("tok-2");
  await second;
  assert.equal(JSON.parse(page.calls[1].init.body).turnstileToken, "tok-2");
});

test("sem token a tempo, envia mesmo assim, sem o campo", async () => {
  const page = load();
  await page.window.fetch(CRM, { method: "POST", body: JSON.stringify({ a: 1 }) });
  assert.deepEqual(JSON.parse(page.calls[0].init.body), { a: 1 });
});

test("sem a API do Turnstile, o envio segue normalmente", async () => {
  const page = load({ turnstile: false });
  await page.window.fetch(CRM, { method: "POST", body: "{}" });
  assert.equal(page.calls[0].init.body, "{}");
});

test("não mexe em outras chamadas", async () => {
  const page = load();
  page.solve("tok-1");
  const other = { method: "POST", body: JSON.stringify({ x: 1 }) };
  await page.window.fetch("https://modal-easy.example/", other);
  await page.window.fetch(CRM, { method: "GET" });
  await page.window.fetch(CRM, { method: "POST", body: "texto que não é JSON" });
  assert.equal(page.calls[0].init, other);
  assert.equal(page.calls[2].init.body, "texto que não é JSON");
  assert.deepEqual(page.resets, []);
});
