/**
 * ABM_Envio.gs — Torre de Controle GRF
 *
 * A aba "ABM" guarda só a ÚLTIMA posição. Para a torre marcar saída e
 * chegada ela precisa da SEQUÊNCIA de posições. Este arquivo manda, a cada
 * coleta, a posição das placas programadas para o mesmo histórico que o app
 * de celular usa (função "posicao" no Supabase da torre). A torre já lê esse
 * histórico quando a placa não responde no Eclipse — o script da torre não
 * muda nada.
 *
 * Chamado no fim de coletarABM(). Configurar (Propriedades do script):
 *   CELULAR_GPS_URL           (já existe)
 *   CELULAR_GPS_TOKEN_ENVIO   token de ENVIO (o mesmo do app GRF Rastreador)
 * Sem CELULAR_GPS_TOKEN_ENVIO fica desligado.
 */

var ABM_ENVIO_HORAS_MAX = 36;   // posição mais velha que isso não interessa à torre

/** Placas da Programação a partir de ontem ("JOO4E99 [MEC4A02]" -> JOO4E99). */
function abmPlacasProgramadas_() {
  var sh = SpreadsheetApp.getActive().getSheetByName("Programação");
  if (!sh || sh.getLastRow() < 2) return {};
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  var corte = new Date(); corte.setHours(0, 0, 0, 0); corte.setDate(corte.getDate() - 1);
  var placas = {};
  vals.forEach(function(r) {
    var dia = Object.prototype.toString.call(r[0]) === "[object Date]" ? r[0] : null;
    if (dia && dia < corte) return;
    var placa = String(r[1] || "").trim().split(/[\s\[]/)[0].toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (placa.length >= 7) placas[placa] = true;
  });
  return placas;
}

/** porPlaca: { PLACA: registro bruto da ABM } (o mesmo objeto do coletarABM). */
function montarEnvioABM_(porPlaca, programadas, agora) {
  var locs = [];
  Object.keys(porPlaca).forEach(function(placaBruta) {
    var placa = placaBruta.replace(/[^A-Z0-9]/g, "");
    if (!programadas[placa]) return;
    var p = porPlaca[placaBruta];
    var dt = parseData_(p.dataposicao);
    var lat = Number(p.latitude), lon = Number(p.longitude);
    if (!dt || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) return;
    if ((agora - dt) / 36e5 > ABM_ENVIO_HORAS_MAX || dt - agora > 10 * 60000) return;
    var vel = Number(p.velocidade);
    vel = isFinite(vel) && vel >= 0 ? vel : null;
    locs.push({
      device_id: placa,
      timestamp: dt.toISOString(),
      is_moving: vel !== null && vel > 3,
      coords: { latitude: lat, longitude: lon, speed: vel === null ? -1 : vel / 3.6, heading: -1 },
      extras: { fonte: "ABM", tecnologia: String(p.tecnologia || "") }
    });
  });
  return locs;
}

function enviarABMParaTorre_(porPlaca) {
  var props = PropertiesService.getScriptProperties();
  var base = String(props.getProperty("CELULAR_GPS_URL") || "").trim().replace(/\/+$/, "");
  var token = String(props.getProperty("CELULAR_GPS_TOKEN_ENVIO") || "").trim();
  if (!base || !token) {
    Logger.log("ABM → torre: DESLIGADO — falta " + (!base ? "CELULAR_GPS_URL" : "CELULAR_GPS_TOKEN_ENVIO") + " nas Propriedades do script");
    return { enviados: 0, motivo: "desligado" };
  }

  var locs = montarEnvioABM_(porPlaca, abmPlacasProgramadas_(), new Date());
  if (!locs.length) { Logger.log("ABM → torre: nenhuma placa programada com posição recente"); return { enviados: 0 }; }

  var resp = UrlFetchApp.fetch(base + "/" + token, {
    method: "post", contentType: "application/json",
    payload: JSON.stringify({ location: locs }), muteHttpExceptions: true
  });
  Logger.log("ABM → torre: %s placas, HTTP %s %s", locs.length, resp.getResponseCode(), resp.getContentText().slice(0, 120));
  return { enviados: locs.length, codigo: resp.getResponseCode() };
}
