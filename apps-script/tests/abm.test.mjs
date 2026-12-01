// Teste do coletor ABM + envio para a torre.
// node --experimental-strip-types apps-script/tests/abm.test.mjs
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { deJson } from "../piloto-gps-celular/funcao-posicao/parse.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));
process.env.TZ = "America/Sao_Paulo";

const props = { ABM_USER: "u", ABM_PASS: "p", CELULAR_GPS_URL: "https://x.supabase.co/functions/v1/posicao", CELULAR_GPS_TOKEN_ENVIO: "TOKENVIO" };
const enviados = [];
const logs = [];
const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
const ontem2 = new Date(hoje); ontem2.setDate(ontem2.getDate() - 3);
const prog = [["Data", "Placa"], [hoje, "MQA4D12 "], [hoje, "JOO4E99 [MEC4A02]"], [hoje, "HKR0124"], [ontem2, "TUK9I74"]];
const abaABM = [];

const fmt = (d) => { const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const agora = new Date();
const ha = (min) => fmt(new Date(agora.getTime() - min * 60000));
const posicoes = [
  { placa: "MQA4D12", dataposicao: ha(3), latitude: "-21.7249", longitude: "-41.3201", velocidade: "52", ignicao: "S", tecnologia: "ONIXSAT" },
  { placa: "MQA4D12", dataposicao: ha(40), latitude: "-21.7", longitude: "-41.3", velocidade: "0" },          // mais velha, descartada
  { placa: "JOO4E99", dataposicao: ha(1), latitude: "-22.1211", longitude: "-43.1642", velocidade: "0", ignicao: "N" },
  { placa: "TUK9I74", dataposicao: ha(5), latitude: "-22.79", longitude: "-43.34", velocidade: "10" },        // programada há 3 dias: fora
  { placa: "MTO5880", dataposicao: ha(2), latitude: "-22.53", longitude: "-43.22", velocidade: "38" },        // não programada: fora
  { placa: "HKR0124", dataposicao: ha(60 * 50), latitude: "-22.6", longitude: "-43.2", velocidade: "0" },    // 50h sem sinal: fora
];
const html = `<html><script>var posicoes = ${JSON.stringify(posicoes)}; desenhar();</script></html>`;

function resp(code, body, headers = {}) { return { getResponseCode: () => code, getContentText: () => body, getAllHeaders: () => headers }; }
const sheet = (m) => ({
  getLastRow: () => m.length,
  getRange: (r, c, nr, nc) => ({
    getValues: () => m.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)),
    setValues: (v) => { v.forEach((row, i) => { m[r - 1 + i] = row; }); return { setFontWeight: () => {} }; },
    setFontWeight: () => {},
  }),
  clearContents: () => { m.length = 0; },
});
const ctx = {
  Logger: { log: (...a) => logs.push(a.join(" ")) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
  SpreadsheetApp: { getActive: () => ({ getSheetByName: (n) => (n === "Programação" ? sheet(prog) : n === "ABM" ? sheet(abaABM) : null), insertSheet: () => sheet(abaABM) }) },
  UrlFetchApp: {
    fetch: (url, o = {}) => {
      if (url.endsWith("/login") && !o.method) return resp(200, '<input name="_token" value="T1">', { "Set-Cookie": ["laravel_session=a; path=/"] });
      if (url.endsWith("/login")) return resp(302, "", { "Set-Cookie": "laravel_session=b; path=/", Location: "/login" });
      if (url.endsWith("/map")) return resp(200, html);
      if (url.includes("/posicao/")) { enviados.push({ url, o }); return resp(200, '{"ok":true,"gravadas":2}'); }
      throw new Error("url inesperada " + url);
    },
  },
  ScriptApp: {},
};
vm.createContext(ctx);
for (const f of ["ABM_Coletor.gs", "ABM_Envio.gs"]) vm.runInContext(fs.readFileSync(path.join(dir, "..", f), "utf8"), ctx);

ctx.coletarABM();

// a aba ABM continua igual
assert.equal(abaABM[0][0], "Placa");
assert.equal(abaABM.length, 1 + 5);
// o envio
assert.equal(enviados.length, 1);
assert.equal(enviados[0].url, "https://x.supabase.co/functions/v1/posicao/TOKENVIO");
const corpo = JSON.parse(enviados[0].o.payload);
const placas = corpo.location.map((l) => l.device_id).sort();
assert.deepEqual(placas, ["JOO4E99", "MQA4D12"], "só programadas de hoje/ontem, com posição de até 36h");
// o servidor entende
const lidos = deJson(corpo);
const mqa = lidos.find((x) => x.placa === "MQA4D12");
assert.equal(mqa.velocidade_kmh, 52);
assert.equal(mqa.em_movimento, true);
assert.equal(mqa.lat, -21.7249);
assert.equal(new Date(mqa.registrado_em).getTime(), new Date(posicoes[0].dataposicao.replace(" ", "T")).getTime());
assert.equal(lidos.find((x) => x.placa === "JOO4E99").em_movimento, false);
console.log("1 ok — aba ABM gravada + 2 placas programadas enviadas e aceitas pelo servidor");
console.log("   " + logs.filter((l) => l.includes("torre")).join("\n   "));

// envio falhando não derruba a coleta
ctx.UrlFetchApp.fetch = ((orig) => (url, o) => { if (url.includes("/posicao/")) throw new Error("sem rede"); return orig(url, o); })(ctx.UrlFetchApp.fetch);
abaABM.length = 0; logs.length = 0;
ctx.coletarABM();
assert.equal(abaABM.length, 6);
assert.ok(logs.some((l) => l.includes("ABM → torre: sem rede")));
console.log("2 ok — falha no envio não atrapalha a aba ABM");

// desligado sem token
delete props.CELULAR_GPS_TOKEN_ENVIO; enviados.length = 0;
assert.equal(ctx.enviarABMParaTorre_({}).motivo, "desligado");
console.log("3 ok — sem CELULAR_GPS_TOKEN_ENVIO fica desligado\nTODOS OS TESTES DA ABM OK");
