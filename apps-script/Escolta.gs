/**
 * Escolta.gs — Torre de Controle GRF
 *
 * Ponto de espera da escolta: quando cada caminhão CHEGOU, quando foi
 * LIBERADO (saiu do ponto) e QUANTO TEMPO esperou. Vira a aba "Escolta",
 * para cobrar a escolta com número.
 *
 * NÃO mexe na torre: arquivo próprio, gatilho próprio, aba própria.
 * Não escreve na Programação, no Monitoramento nem no Histórico.
 *
 * De onde vêm as posições: o mesmo histórico que a torre já lê para as
 * placas sem Eclipse (ABM a cada 5 min + app GRF Rastreador), pela função
 * "posicao" do Supabase. Usa as propriedades que já existem:
 *   CELULAR_GPS_URL, CELULAR_GPS_TOKEN (leitura)
 *
 * Ligar: rode instalarGatilhoEscolta() uma vez (roda a cada 10 min).
 * Desligar: apague o gatilho "atualizarEscolta" em Acionadores.
 */

var ESCOLTA_PONTO = { nome: "Ponto de espera da escolta", lat: -22.63113, lon: -43.28558, raio: 300 };
var ESCOLTA_ALERTA_MIN = 60;      // espera acima disso aparece como ALERTA
var ESCOLTA_MIN_PERMANENCIA = 5;  // passar pelo ponto andando não conta
var ESCOLTA_ABA = "Escolta";
var ESCOLTA_TZ = "America/Sao_Paulo";
var ESCOLTA_CAB = ["Data", "Placa", "Rota", "Transportadora", "Chegada escolta", "Saída escolta",
                   "Espera (min)", "Situação", "Última posição no ponto", "Atualizado em"];

function escDistancia_(lat1, lon1, lat2, lon2) {
  var R = 6371000, r = Math.PI / 180;
  var dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

function escPlaca_(v) {
  return String(v || "").trim().split(/[\s\[]/)[0].toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function escEhData_(v) { return Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime()); }

function escDia_(d) { return Utilities.formatDate(d, ESCOLTA_TZ, "dd/MM/yyyy"); }

/**
 * Visitas ao ponto: trechos seguidos de posições dentro do raio.
 * pontos: [{t: Date, lat, lon}] em ordem de tempo.
 * Retorna [{chegada, saida|null, ultimaDentro}] só das visitas que duraram
 * ao menos ESCOLTA_MIN_PERMANENCIA (quem só passou pela pista não conta).
 */
function escVisitas_(pontos, ponto) {
  var visitas = [], atual = null;
  pontos.forEach(function(p) {
    var dentro = escDistancia_(p.lat, p.lon, ponto.lat, ponto.lon) <= ponto.raio;
    if (dentro) {
      if (!atual) atual = { chegada: p.t, saida: null, ultimaDentro: p.t };
      else atual.ultimaDentro = p.t;
    } else if (atual) {
      atual.saida = p.t;
      visitas.push(atual);
      atual = null;
    }
  });
  if (atual) visitas.push(atual);
  // Parou de verdade = duas posições ou mais DENTRO do ponto, com 5 min ou
  // mais entre a primeira e a última. Com a ABM mandando a cada 5 min, quem
  // só passa pela rodovia às vezes cai com UMA posição dentro do raio — isso
  // não é espera. Quem chegou e continua lá (sem saída ainda) só entra quando
  // a segunda posição confirmar.
  return visitas.filter(function(v) {
    return (v.ultimaDentro - v.chegada) / 60000 >= ESCOLTA_MIN_PERMANENCIA;
  });
}

/** Placas do dia na Programação: {PLACA: {rota, transportadora, data}} */
function escProgramacao_() {
  var sh = SpreadsheetApp.getActive().getSheetByName("Programação");
  if (!sh || sh.getLastRow() < 2) return {};
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  var hoje = escDia_(new Date());
  var out = {};
  vals.forEach(function(r) {
    if (!escEhData_(r[0]) || escDia_(r[0]) !== hoje) return;
    var placa = escPlaca_(r[1]);
    if (placa.length >= 7) out[placa] = { rota: String(r[2] || "").trim(), transportadora: String(r[3] || "").trim(), data: hoje };
  });
  return out;
}

function escBuscarPosicoes_(placas) {
  var props = PropertiesService.getScriptProperties();
  var base = String(props.getProperty("CELULAR_GPS_URL") || "").trim().replace(/\/+$/, "");
  var token = String(props.getProperty("CELULAR_GPS_TOKEN") || "").trim();
  if (!base || !token) throw new Error("faltam CELULAR_GPS_URL / CELULAR_GPS_TOKEN nas Propriedades do script");
  var todas = {};
  for (var i = 0; i < placas.length; i += 60) {
    var lote = placas.slice(i, i + 60);
    var resp = UrlFetchApp.fetch(base + "/" + token + "?horas=36&placas=" + encodeURIComponent(lote.join(",")),
      { muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw new Error("histórico de posições: HTTP " + resp.getResponseCode());
    var obj = JSON.parse(resp.getContentText());
    lote.forEach(function(p) {
      todas[p] = ((obj.posicoes || {})[p] || []).map(function(x) {
        return { t: new Date(x.registrado_em), lat: Number(x.lat), lon: Number(x.lon) };
      }).filter(function(x) { return !isNaN(x.t.getTime()) && isFinite(x.lat) && isFinite(x.lon); })
        .sort(function(a, b) { return a.t - b.t; });
    });
  }
  return todas;
}

/** Roda pelo gatilho a cada 10 min. */
function atualizarEscolta() {
  var agora = new Date();
  var prog = escProgramacao_();
  var placas = Object.keys(prog);
  if (!placas.length) { Logger.log("Escolta: Programação sem placas de hoje"); return; }

  // janela do dia operacional: véspera 21h até agora
  var ini = new Date(agora); ini.setHours(0, 0, 0, 0); ini.setHours(ini.getHours() - 3);
  var posicoes = escBuscarPosicoes_(placas);

  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(ESCOLTA_ABA) || ss.insertSheet(ESCOLTA_ABA);
  if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, ESCOLTA_CAB.length).setValues([ESCOLTA_CAB]).setFontWeight("bold");
  var n = sh.getLastRow() - 1;
  var linhas = n > 0 ? sh.getRange(2, 1, n, ESCOLTA_CAB.length).getValues() : [];
  var idx = {};
  linhas.forEach(function(r, i) {
    var d = escEhData_(r[0]) ? escDia_(r[0]) : String(r[0]);
    idx[d + "|" + escPlaca_(r[1])] = i;
  });

  // As linhas de HOJE são refeitas a cada rodada (corrige sozinho o que
  // mudou de regra ou de posição); as dos dias anteriores ficam como estão.
  var hojeTxt = escDia_(agora);
  var totalAntes = linhas.length;
  var antigas = {};
  linhas = linhas.filter(function(r) {
    var d = escEhData_(r[0]) ? escDia_(r[0]) : String(r[0]);
    if (d === hojeTxt) { antigas[escPlaca_(r[1])] = true; return false; }
    return true;
  });
  idx = {};
  linhas.forEach(function(r, i) {
    var d = escEhData_(r[0]) ? escDia_(r[0]) : String(r[0]);
    idx[d + "|" + escPlaca_(r[1])] = i;
  });

  var novas = 0, atualizadas = 0, alertas = [];
  placas.forEach(function(placa) {
    var pts = (posicoes[placa] || []).filter(function(p) { return p.t >= ini; });
    var visitas = escVisitas_(pts, ESCOLTA_PONTO);
    if (!visitas.length) return;
    var v = visitas[0];                             // a da ida (a volta passando não conta)
    var fim = v.saida || agora;
    var espera = Math.round((fim - v.chegada) / 60000);
    var situacao = v.saida ? "Liberado" : "Aguardando";
    if (espera > ESCOLTA_ALERTA_MIN) situacao += " — ALERTA (> " + ESCOLTA_ALERTA_MIN + " min)";
    if (!v.saida && espera > ESCOLTA_ALERTA_MIN) alertas.push(placa + " aguardando escolta há " + espera + " min");

    var dados = prog[placa];
    var linha = [dados.data, placa, dados.rota, dados.transportadora, v.chegada, v.saida || "",
                 espera, situacao, v.ultimaDentro, agora];
    var k = dados.data + "|" + placa;
    if (k in idx) linhas[idx[k]] = linha;
    else { idx[k] = linhas.length; linhas.push(linha); }
    if (antigas[placa]) atualizadas++; else novas++;
  });

  if (totalAntes > linhas.length) sh.getRange(2, 1, totalAntes, ESCOLTA_CAB.length).clearContent();
  if (linhas.length) {
    sh.getRange(2, 1, linhas.length, ESCOLTA_CAB.length).setValues(linhas);
    sh.getRange(2, 5, linhas.length, 2).setNumberFormat("dd/MM HH:mm");
    sh.getRange(2, 9, linhas.length, 2).setNumberFormat("dd/MM HH:mm");
  }
  Logger.log("Escolta: %s novas, %s atualizadas%s", novas, atualizadas,
             alertas.length ? " | ALERTAS: " + alertas.join("; ") : "");
}

/** Indicador para cobrar a escolta: rode quando quiser (ou use a aba). */
function resumoEscolta() {
  var sh = SpreadsheetApp.getActive().getSheetByName(ESCOLTA_ABA);
  if (!sh || sh.getLastRow() < 2) { Logger.log("Escolta: sem registros ainda"); return null; }
  var r = sh.getRange(2, 1, sh.getLastRow() - 1, ESCOLTA_CAB.length).getValues()
    .filter(function(x) { return String(x[7]).indexOf("Liberado") === 0; });
  if (!r.length) { Logger.log("Escolta: nenhuma liberação registrada ainda"); return null; }
  var esperas = r.map(function(x) { return Number(x[6]) || 0; });
  var soma = esperas.reduce(function(a, b) { return a + b; }, 0);
  var res = {
    liberacoes: r.length,
    mediaMin: Math.round(soma / r.length),
    maiorMin: Math.max.apply(null, esperas),
    acimaDoLimite: esperas.filter(function(e) { return e > ESCOLTA_ALERTA_MIN; }).length
  };
  Logger.log("Escolta: %s liberações | média %s min | maior %s min | %s acima de %s min",
             res.liberacoes, res.mediaMin, res.maiorMin, res.acimaDoLimite, ESCOLTA_ALERTA_MIN);
  return res;
}

function instalarGatilhoEscolta() {
  ScriptApp.getProjectTriggers().filter(function(t) { return t.getHandlerFunction() === "atualizarEscolta"; })
    .forEach(function(t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("atualizarEscolta").timeBased().everyMinutes(10).create();
}

/**
 * Para o painel (chamado pelo doGet da torre, protegido por try/catch).
 * Esperas de hoje + indicador dos últimos `dias` dias.
 */
function lerEscoltaPainel_(dias) {
  dias = dias || 30;
  var sh = SpreadsheetApp.getActive().getSheetByName(ESCOLTA_ABA);
  var base = { ponto: ESCOLTA_PONTO, limiteMin: ESCOLTA_ALERTA_MIN, hoje: [], resumo: null };
  if (!sh || sh.getLastRow() < 2) return base;
  var agora = new Date();
  var hoje = escDia_(agora);
  var corte = new Date(agora.getTime() - dias * 86400000);
  var iso = function(v) { return escEhData_(v) ? v.toISOString() : null; };
  var linhas = sh.getRange(2, 1, sh.getLastRow() - 1, ESCOLTA_CAB.length).getValues();

  var periodo = [], porTransp = {};
  linhas.forEach(function(r) {
    var dia = escEhData_(r[0]) ? escDia_(r[0]) : String(r[0]);
    var chegada = escEhData_(r[4]) ? r[4] : null;
    if (!chegada) return;
    var saida = escEhData_(r[5]) ? r[5] : null;
    var espera = saida ? Math.round((saida - chegada) / 60000) : Math.round((agora - chegada) / 60000);
    var item = {
      data: dia, placa: escPlaca_(r[1]), rota: String(r[2] || ""), transportadora: String(r[3] || ""),
      chegada: iso(chegada), saida: iso(saida), esperaMin: espera,
      aguardando: !saida, alerta: espera > ESCOLTA_ALERTA_MIN
    };
    if (dia === hoje) base.hoje.push(item);
    if (saida && chegada >= corte) {
      periodo.push(espera);
      var t = item.transportadora || "—";
      var g = porTransp[t] || (porTransp[t] = { nome: t, liberacoes: 0, soma: 0, maiorMin: 0, acimaDoLimite: 0 });
      g.liberacoes++; g.soma += espera; g.maiorMin = Math.max(g.maiorMin, espera);
      if (espera > ESCOLTA_ALERTA_MIN) g.acimaDoLimite++;
    }
  });
  base.hoje.sort(function(a, b) { return (b.aguardando - a.aguardando) || (b.esperaMin - a.esperaMin); });
  if (periodo.length) {
    var soma = periodo.reduce(function(a, b) { return a + b; }, 0);
    base.resumo = {
      dias: dias, liberacoes: periodo.length,
      mediaMin: Math.round(soma / periodo.length),
      maiorMin: Math.max.apply(null, periodo),
      acimaDoLimite: periodo.filter(function(e) { return e > ESCOLTA_ALERTA_MIN; }).length,
      transportadoras: Object.keys(porTransp).map(function(k) {
        var g = porTransp[k];
        return { nome: g.nome, liberacoes: g.liberacoes, mediaMin: Math.round(g.soma / g.liberacoes),
                 maiorMin: g.maiorMin, acimaDoLimite: g.acimaDoLimite };
      }).sort(function(a, b) { return b.mediaMin - a.mediaMin; })
    };
  }
  return base;
}
