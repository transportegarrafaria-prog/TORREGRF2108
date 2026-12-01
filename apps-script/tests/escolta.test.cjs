/* node apps-script/tests/escolta.test.cjs */
process.env.TZ = "America/Sao_Paulo";
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), assert = require("node:assert/strict");

const agora = new Date();
const min = (m) => new Date(agora.getTime() - m * 60000).toISOString();
const E = { lat: -22.63113, lon: -43.28558 };
const perto = (dLat) => ({ lat: E.lat + dLat, lon: E.lon });   // 0.0009° ≈ 100 m
const longe = { lat: -22.70, lon: -43.30 };
const hist = {
  // chegou há 100 min, liberado há 20 min -> 80 min, ALERTA
  AAA1A11: [ { ...longe, t: min(110) }, { ...perto(0.0009), t: min(100) }, { ...perto(0), t: min(60) }, { ...perto(0.001), t: min(25) }, { ...longe, t: min(20) } ],
  // chegou há 30 min e continua lá -> Aguardando 30
  BBB2B22: [ { ...longe, t: min(40) }, { ...perto(0), t: min(30) }, { ...perto(0.0005), t: min(5) } ],
  // só passou pela pista (1 ponto dentro, 2 min) -> não conta
  CCC3C33: [ { ...longe, t: min(12) }, { ...perto(0), t: min(10) }, { ...longe, t: min(8) } ],
  // 1 posição dentro e a seguinte 5 min depois já fora: passou pela pista
  FFF6F66: [ { ...longe, t: min(20) }, { ...perto(0), t: min(15) }, { ...longe, t: min(10) } ],
  // esperando há 90 min -> Aguardando + ALERTA
  DDD4D44: [ { ...perto(0), t: min(90) }, { ...perto(0.0002), t: min(1) } ],
  // não está na Programação de hoje
  EEE5E55: [ { ...perto(0), t: min(90) }, { ...perto(0), t: min(1) } ],
};
const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
const ontem = new Date(hoje); ontem.setDate(ontem.getDate() - 1);
const prog = [["Data", "Placa", "Rota", "Transp"], [hoje, "AAA1A11 ", "OLARIA", "T1"], [hoje, "BBB2B22 [ZZZ9Z99]", "PENHA", "T2"],
  [hoje, "CCC3C33", "CAXIAS", "T3"], [hoje, "DDD4D44", "OLARIA", "T1"], [hoje, "FFF6F66", "OLARIA", "T1"], [ontem, "EEE5E55", "OLARIA", "T1"]];
const escolta = [];
const logs = [];
let pedidos = [];
const sheet = (m) => ({
  getLastRow: () => m.length,
  getRange: (r, c, nr, nc) => ({
    getValues: () => m.slice(r - 1, r - 1 + nr).map((x) => x.slice(c - 1, c - 1 + nc)),
    setValues: (v) => { v.forEach((row, i) => { m[r - 1 + i] = row.slice(); }); return { setFontWeight() {} }; },
    setNumberFormat: () => {}, setFontWeight: () => {},
    clearContent: () => { for (let i = r - 1; i < r - 1 + nr && i < m.length; i++) m[i] = m[i].map(() => ""); },
  }),
});
const ctx = {
  Logger: { log: (f, ...a) => { let i = 0; logs.push(String(f).replace(/%s/g, () => a[i++])); } },
  Utilities: { formatDate: (d) => { const p = (n) => String(n).padStart(2, "0"); return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`; } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ CELULAR_GPS_URL: "https://x/posicao", CELULAR_GPS_TOKEN: "LEIT" })[k] }) },
  SpreadsheetApp: { getActive: () => ({ getSheetByName: (n) => n === "Programação" ? sheet(prog) : n === "Escolta" && escolta.length ? sheet(escolta) : null, insertSheet: () => sheet(escolta) }) },
  UrlFetchApp: { fetch: (url) => { pedidos.push(url); const q = decodeURIComponent(url.split("placas=")[1]).split(",");
    const posicoes = {}; q.forEach((p) => { posicoes[p] = (hist[p] || []).map((x) => ({ registrado_em: x.t, lat: x.lat, lon: x.lon })); });
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, posicoes }) }; } },
  ScriptApp: {},
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "Escolta.gs"), "utf8"), ctx);

ctx.atualizarEscolta();
assert.equal(pedidos.length, 1, "uma chamada só para todas as placas");
assert.match(pedidos[0], /\/LEIT\?horas=36&placas=/);
assert.ok(!decodeURIComponent(pedidos[0]).includes("EEE5E55"), "placa de ontem fica de fora");
const porPlaca = Object.fromEntries(escolta.slice(1).map((r) => [r[1], r]));
assert.deepEqual(Object.keys(porPlaca).sort(), ["AAA1A11", "BBB2B22", "DDD4D44"]);
assert.equal(porPlaca.AAA1A11[6], 80); assert.match(porPlaca.AAA1A11[7], /^Liberado — ALERTA/);
assert.equal(porPlaca.BBB2B22[6], 30); assert.equal(porPlaca.BBB2B22[7], "Aguardando");
assert.equal(porPlaca.DDD4D44[6], 90); assert.match(porPlaca.DDD4D44[7], /^Aguardando — ALERTA/);
assert.equal(porPlaca.BBB2B22[5], "");
assert.match(logs.join("\n"), /3 novas, 0 atualizadas \| ALERTAS: DDD4D44 aguardando escolta há 90 min/);
console.log("1 ok — chegada, liberação, espera e alertas\n   " + logs.at(-1));

// segunda rodada: BBB2B22 foi liberado -> atualiza a mesma linha, não duplica
hist.BBB2B22.push({ ...longe, t: min(0) });
ctx.atualizarEscolta();
assert.equal(escolta.filter((r) => r[1]).length, 4);
const b = escolta.find((r) => r[1] === "BBB2B22");
assert.equal(b[7], "Liberado"); assert.equal(b[6], 30);
console.log("2 ok — liberação atualiza a linha sem duplicar");

// linha falsa de hoje gravada pela regra antiga (passou pela pista) some na rodada seguinte;
// linha de outro dia fica intacta
const ontemTxt = ctx.Utilities.formatDate(ontem);
escolta.push([ctx.Utilities.formatDate(hoje), "FFF6F66", "OLARIA", "T1", new Date(), new Date(), 5, "Liberado", new Date(), new Date()]);
escolta.push([ontemTxt, "ZZZ0Z00", "OLARIA", "T9", new Date(), new Date(), 40, "Liberado", new Date(), new Date()]);
ctx.atualizarEscolta();
const vivas = escolta.slice(1).filter((r) => r[1]);
assert.deepEqual(vivas.map((r) => r[1]).sort(), ["AAA1A11", "BBB2B22", "DDD4D44", "ZZZ0Z00"]);
assert.ok(!vivas.some((r) => r[1] === "FFF6F66"), "quem só passou pela pista não fica");
// tira a linha de ontem para o resto do teste continuar igual
escolta.splice(escolta.findIndex((r) => r[1] === "ZZZ0Z00"), 1);
console.log("2b ok — passagem pela pista não conta e a linha falsa de hoje é removida");

const res = ctx.resumoEscolta();
assert.deepEqual({ ...res }, { liberacoes: 2, mediaMin: 55, maiorMin: 80, acimaDoLimite: 1 });
console.log("3 ok — indicador: " + logs.at(-1) + "\nTODOS OS TESTES DA ESCOLTA OK");

// painel: hoje + indicador
const painel = ctx.lerEscoltaPainel_();
assert.equal(painel.hoje.length, 3);
assert.equal(painel.hoje[0].placa, "DDD4D44");          // aguardando e maior espera primeiro
assert.equal(painel.hoje[0].aguardando, true); assert.equal(painel.hoje[0].alerta, true);
assert.equal(painel.resumo.liberacoes, 2); assert.equal(painel.resumo.mediaMin, 55);
assert.equal(JSON.stringify(painel.resumo.transportadoras.map((t) => [t.nome, t.mediaMin])), JSON.stringify([["T1", 80], ["T2", 30]]));
JSON.stringify(painel); // serializável para o doGet
console.log("4 ok — dados do painel (hoje + indicador por transportadora)");
