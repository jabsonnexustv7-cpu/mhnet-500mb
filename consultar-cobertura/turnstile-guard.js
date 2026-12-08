/*
 * Turnstile no envio de pré-venda ao CRM (incidente c88840ab, 08/12/2026).
 *
 * Carregado como primeiro script do <head>, embrulha o fetch nativo antes das outras camadas.
 * Em todo POST para /api/v1/public/site-pre-sales com corpo JSON, acrescenta "turnstileToken".
 * Nunca impede o envio: se o token não chegar em WAIT_MS, a pré-venda segue sem ele.
 * O backend decide o que fazer (modo monitor só registra; enforce recusa sem token válido).
 */
(function () {
  "use strict";
  if (typeof window === "undefined" || window.__wtTurnstileGuard) return;
  window.__wtTurnstileGuard = true;

  var SITE_KEY = "0x4AAAAAAGl0FCTUGgmL_Nah";
  var PRE_SALE_PATH = "/api/v1/public/site-pre-sales";
  var WAIT_MS = 4000;
  var TOKEN_TTL_MS = 280000; // tokens valem 300 s e são de uso único
  var nativeFetch = window.fetch;
  if (typeof nativeFetch !== "function") return;

  var token = "";
  var tokenAt = 0;
  var widgetId = null;
  var waiters = [];

  function deliver(value) {
    token = value || "";
    tokenAt = Date.now();
    var pending = waiters;
    waiters = [];
    for (var i = 0; i < pending.length; i += 1) pending[i](token);
  }

  function render() {
    if (widgetId !== null || !window.turnstile || !document.body) return;
    var box = document.createElement("div");
    box.id = "wt-turnstile";
    box.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483000";
    document.body.appendChild(box);
    try {
      widgetId = window.turnstile.render(box, {
        sitekey: SITE_KEY,
        action: "site_pre_sale",
        appearance: "interaction-only",
        callback: deliver,
        "expired-callback": function () { token = ""; },
        "error-callback": function () { deliver(""); return true; }
      });
    } catch (error) {
      widgetId = null;
    }
  }

  window.__wtTurnstileOnload = function () {
    if (document.body) render();
    else document.addEventListener("DOMContentLoaded", render);
  };

  try {
    var script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__wtTurnstileOnload";
    script.async = true;
    script.defer = true;
    (document.head || document.documentElement).appendChild(script);
  } catch (error) {
    /* sem Turnstile, os envios seguem sem token */
  }

  function freshToken() {
    if (token && Date.now() - tokenAt < TOKEN_TTL_MS) return Promise.resolve(token);
    return new Promise(function (resolve) {
      waiters.push(resolve);
      setTimeout(function () { resolve(""); }, WAIT_MS);
    });
  }

  function consumeToken() {
    token = "";
    if (window.turnstile && widgetId !== null) {
      try { window.turnstile.reset(widgetId); } catch (error) { /* ignora */ }
    }
  }

  function preSalePayload(input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var method = String((init && init.method) || "GET").toUpperCase();
    if (url.indexOf(PRE_SALE_PATH) === -1 || method !== "POST" || !init || typeof init.body !== "string") return null;
    try {
      var payload = JSON.parse(init.body);
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.turnstileToken) return null;
      return payload;
    } catch (error) {
      return null;
    }
  }

  window.fetch = function (input, init) {
    var payload = null;
    try { payload = preSalePayload(input, init); } catch (error) { payload = null; }
    if (!payload) return nativeFetch.apply(this, arguments);
    return freshToken().then(function (value) {
      var nextInit = init;
      if (value) {
        payload.turnstileToken = value;
        consumeToken();
        nextInit = Object.assign({}, init, { body: JSON.stringify(payload) });
      }
      return nativeFetch.call(window, input, nextInit);
    });
  };
})();
