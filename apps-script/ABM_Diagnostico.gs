/**
 * ABM_Diagnostico.gs — rode diagnosticarPlacasABM() e mande o registro.
 * Procura placas na página do mapa da ABM (a mesma que o coletor lê).
 * Só lê; não grava nada. Pode apagar este arquivo depois.
 */
function diagnosticarPlacasABM() {
  var procurar = ["KWN7H48", "RJN4I58"];   // placas a investigar

  var props = PropertiesService.getScriptProperties();
  var cookies = abmLogin_(props.getProperty("ABM_USER"), props.getProperty("ABM_PASS"));
  var resp = UrlFetchApp.fetch(ABM_BASE + "/map", { headers: { Cookie: cookies }, followRedirects: true, muteHttpExceptions: true });
  var html = resp.getContentText();
  var posicoes = extrairPosicoes_(html) || [];
  Logger.log("Mapa: HTTP %s, %s caracteres, %s posições no array", resp.getResponseCode(), html.length, posicoes.length);

  // Que filtros/campos o mapa usa (ajuda a entender por que alguém fica de fora)
  if (posicoes[0]) Logger.log("Campos de cada posição: " + Object.keys(posicoes[0]).join(", "));
  var empresas = {};
  posicoes.forEach(function(p) { var e = String(p.empresa || "—"); empresas[e] = (empresas[e] || 0) + 1; });
  Logger.log("Por empresa: " + JSON.stringify(empresas));

  procurar.forEach(function(placa) {
    var re = new RegExp(placa.slice(0, 3) + "[\\s-]?" + placa.slice(3), "i");
    var noArray = posicoes.filter(function(p) { return re.test(String(p.placa || "")); });
    var i = html.search(re);
    Logger.log("%s: %s no array do mapa; %s no HTML da página%s", placa, noArray.length,
      i >= 0 ? "APARECE" : "NÃO aparece",
      i >= 0 ? " — trecho: " + html.slice(Math.max(0, i - 200), i + 300).replace(/\s+/g, " ") : "");
    if (noArray.length) Logger.log("  registro: " + JSON.stringify(noArray[0]).slice(0, 600));
  });

  // Outras telas do site que costumam listar veículos (só para saber se existem)
  ["/veiculos", "/veiculo", "/frota", "/monitoramento", "/viagens", "/sm"].forEach(function(caminho) {
    var r = UrlFetchApp.fetch(ABM_BASE + caminho, { headers: { Cookie: cookies }, followRedirects: false, muteHttpExceptions: true });
    var t = r.getContentText();
    var achou = procurar.filter(function(p) { return new RegExp(p.slice(0, 3) + "[\\s-]?" + p.slice(3), "i").test(t); });
    Logger.log("Página %s: HTTP %s, %s caracteres%s", caminho, r.getResponseCode(), t.length,
      achou.length ? " — CONTÉM " + achou.join(", ") : "");
  });
}
