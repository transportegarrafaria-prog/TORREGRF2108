/* Teste do coletor ABM contra um site m3risk simulado (Laravel).
   node apps-script/tests/abm.test.cjs */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const props = { ABM_USUARIO: "teste@exemplo.com", ABM_SENHA: "certa" };
const cache = {};
const logs = [];
let sessaoValida = null;     // valor do laravel_session aceito pelo "servidor"
let chamadas = [];

function resp(code, body, headers) {
  return { getResponseCode: () => code, getContentText: () => body, getAllHeaders: () => headers || {} };
}
function cookieDe(h) { const m = /laravel_session=([^;]+)/.exec((h && h.Cookie) || ""); return m ? m[1] : null; }

const FORM = '<form method="POST" action="/login"><input type="hidden" name="_token" value="TOK123"><input name="email"><input type="password" name="password"></form>';

const ctx = {
  Logger: { log: (s) => logs.push(String(s)) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
  UrlFetchApp: {
    fetch: (url, o) => {
      const u = url.replace("https://ssl.m3risk.com.br", "");
      chamadas.push(o.method.toUpperCase() + " " + u);
      if (u === "/login" && o.method === "get")
        return resp(200, FORM, { "Set-Cookie": ["XSRF-TOKEN=x1%3D; path=/", "laravel_session=anon; path=/; httponly"] });
      if (u === "/login" && o.method === "post") {
        assert.equal(o.payload._token, "TOK123");
        assert.equal(cookieDe(o.headers), "anon");
        if (o.payload.password === "certa") { sessaoValida = "S" + chamadas.length;
          return resp(302, "", { Location: "https://ssl.m3risk.com.br/home", "Set-Cookie": ["XSRF-TOKEN=x2%3D; path=/", "laravel_session=" + sessaoValida + "; path=/"] }); }
        return resp(302, "", { Location: "https://ssl.m3risk.com.br/login", "Set-Cookie": "laravel_session=anon2; path=/" });
      }
      if (u === "/home") return cookieDe(o.headers) === sessaoValida ? resp(200, "<h1>Painel</h1>") : resp(302, "", { Location: "/login" });
      if (u === "/map") return cookieDe(o.headers) === sessaoValida
        ? resp(200, '<meta name="csrf-token" content="CS1"><script src="/js/mapa.js"></script>')
        : resp(302, "", { Location: "/login" });
      if (u === "/js/mapa.js") return resp(200, "function x(){ $.post('/map/buscaultimaposicao', {cliente: 7}, desenhar); }");
      if (u === "/map/buscaultimaposicao") {
        if (cookieDe(o.headers) !== sessaoValida) return resp(302, "", { Location: "https://ssl.m3risk.com.br/login" });
        assert.equal(o.headers["X-XSRF-TOKEN"], "x2=");
        assert.equal(o.headers["X-Requested-With"], "XMLHttpRequest");
        return resp(200, JSON.stringify([{ placa: "HKR0124", lat: -22.8, lng: -43.2, data: "2026-11-30 15:00:00" }, { placa: "TUK9I74", lat: -22.9, lng: -43.3 }]));
      }
      return resp(404, "nao achei " + u);
    },
  },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "ABM_Coletor.gs"), "utf8"), ctx);

// 1. diagnóstico com senha certa
ctx.testeABM();
const log = logs.join("\n");
assert.match(log, /LOGIN: OK/);
assert.match(log, /PÁGINA \/map: HTTP 200/);
assert.match(log, /no arquivo \/js\/mapa.js: .*\$\.post\('\/map\/buscaultimaposicao', \{cliente: 7\}/);
assert.match(log, /MAPA \(GET\): HTTP 200, \d+ caracteres — início: \[\{"placa":"HKR0124"/);
assert.match(log, /MAPA \(POST vazio\): HTTP 200/);
assert.ok(!log.includes("certa"), "a senha não pode aparecer no log");
console.log("1 ok — login + mapa\n" + log.split("\n").map((l) => "   | " + l).join("\n"));

// 2. sessão em cache, depois o servidor derruba a sessão -> relogin automático
let r = ctx.abmBuscarUltimaPosicao_();
assert.ok(r.ok);
assert.equal(r.dados.length, 2);
chamadas = [];
r = ctx.abmBuscarUltimaPosicao_();
assert.ok(r.ok); assert.deepEqual(chamadas, ["GET /map/buscaultimaposicao"]);
sessaoValida = "outra"; chamadas = [];
r = ctx.abmBuscarUltimaPosicao_();
assert.ok(r.ok, JSON.stringify(r));
assert.deepEqual(chamadas, ["GET /map/buscaultimaposicao", "GET /login", "POST /login", "GET /home", "GET /map/buscaultimaposicao"]);
console.log("2 ok — sessão em cache e relogin quando ela cai");

// 3. senha errada
props.ABM_SENHA = "errada"; logs.length = 0; delete cache.abm_cookies;
ctx.testeABM();
assert.match(logs.join("\n"), /LOGIN: FALHOU — login recusado/);
assert.ok(!logs.join("\n").includes("MAPA"));
console.log("3 ok — senha errada detectada");

// 4. desligado
delete props.ABM_USUARIO;
assert.equal(ctx.abmBuscarUltimaPosicao_().ok, false);
console.log("4 ok — sem ABM_USUARIO fica desligado\nTODOS OS TESTES DA ABM OK");
