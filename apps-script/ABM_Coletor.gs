/* ============================================================
   COLETOR ABM (m3risk) — arquivo separado da torre.

   Entra no site da gerenciadora de risco com o login da GRF e lê
   a última posição dos veículos (/map/buscaultimaposicao).

   CONFIGURAÇÃO (Projeto > Configurações > Propriedades do script):
     ABM_USUARIO   e-mail de login
     ABM_SENHA     senha
     ABM_URL       (opcional) padrão https://ssl.m3risk.com.br

   DESLIGAR: apague a propriedade ABM_USUARIO. Nada mais usa a ABM.

   ETAPA 1 (agora): rode testeABM() e mande o log. Ele mostra se o
   login funcionou e o formato da resposta do mapa. Só depois disso
   o coletor é ligado na torre.

   Nenhum dado de acesso fica neste arquivo.
   ============================================================ */

var ABM_URL_PADRAO = "https://ssl.m3risk.com.br";
var ABM_CACHE_COOKIES = "abm_cookies";

function abmConfig_() {
  var p = PropertiesService.getScriptProperties();
  var usuario = String(p.getProperty("ABM_USUARIO") || "").trim();
  var senha = String(p.getProperty("ABM_SENHA") || "");
  if (!usuario || !senha) return null;
  var base = String(p.getProperty("ABM_URL") || ABM_URL_PADRAO).trim().replace(/\/+$/, "");
  return { usuario: usuario, senha: senha, base: base };
}

/* ---------- cookies ---------- */

// Set-Cookie pode vir como texto ou lista, conforme o servidor.
function abmLerSetCookie_(resp) {
  var h = resp.getAllHeaders ? resp.getAllHeaders() : {};
  var v = h["Set-Cookie"] || h["set-cookie"] || [];
  return Array.isArray(v) ? v : [v];
}

function abmJuntarCookies_(pote, resp) {
  abmLerSetCookie_(resp).forEach(function(linha) {
    var par = String(linha || "").split(";")[0];
    var i = par.indexOf("=");
    if (i > 0) pote[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  });
  return pote;
}

function abmCookieHeader_(pote) {
  return Object.keys(pote).map(function(k) { return k + "=" + pote[k]; }).join("; ");
}

function abmCabecalhos_(pote, extra) {
  var h = {
    "Cookie": abmCookieHeader_(pote),
    "User-Agent": "Mozilla/5.0 (TorreGRF; Apps Script)"
  };
  for (var k in (extra || {})) h[k] = extra[k];
  return h;
}

function abmLocal_(resp) {
  var h = resp.getAllHeaders ? resp.getAllHeaders() : {};
  return String(h["Location"] || h["location"] || "");
}

// Página com o formulário de senha = não está logado.
function abmEhTelaDeLogin_(html) {
  return /name=["']password["']/i.test(String(html || ""));
}

/* ---------- login ---------- */

function abmLogin_(cfg) {
  var pote = {};
  var r1 = UrlFetchApp.fetch(cfg.base + "/login", {
    method: "get", followRedirects: false, muteHttpExceptions: true,
    headers: abmCabecalhos_(pote)
  });
  abmJuntarCookies_(pote, r1);
  var html = r1.getContentText();
  var m = html.match(/name=["']_token["'][^>]*value=["']([^"']+)["']/i) ||
          html.match(/value=["']([^"']+)["'][^>]*name=["']_token["']/i) ||
          html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i);
  if (!m) return { ok: false, erro: "não achei o _token na página de login (HTTP " + r1.getResponseCode() + ")" };

  var r2 = UrlFetchApp.fetch(cfg.base + "/login", {
    method: "post", followRedirects: false, muteHttpExceptions: true,
    contentType: "application/x-www-form-urlencoded",
    payload: { _token: m[1], email: cfg.usuario, password: cfg.senha },
    headers: abmCabecalhos_(pote, { "Origin": cfg.base, "Referer": cfg.base + "/login" })
  });
  abmJuntarCookies_(pote, r2);
  var destino = abmLocal_(r2);

  // Confirma: abre para onde o site mandou e vê se ainda é a tela de login.
  var alvo = destino ? (destino.indexOf("http") === 0 ? destino : cfg.base + destino) : cfg.base + "/";
  var r3 = UrlFetchApp.fetch(alvo, {
    method: "get", followRedirects: false, muteHttpExceptions: true,
    headers: abmCabecalhos_(pote)
  });
  abmJuntarCookies_(pote, r3);
  var codigo3 = r3.getResponseCode();
  var logado = !(codigo3 === 200 && abmEhTelaDeLogin_(r3.getContentText())) &&
               !(codigo3 >= 300 && codigo3 < 400 && /\/login\/?$/.test(abmLocal_(r3)));

  return {
    ok: logado,
    cookies: pote,
    erro: logado ? null : "login recusado (usuário/senha?)",
    diag: "POST /login -> HTTP " + r2.getResponseCode() + " para '" + destino + "'; depois " + alvo + " -> HTTP " + codigo3
  };
}

function abmSessao_(cfg, forcarNovo) {
  var cache = CacheService.getScriptCache();
  if (!forcarNovo) {
    var guardado = cache.get(ABM_CACHE_COOKIES);
    if (guardado) { try { return { ok: true, cookies: JSON.parse(guardado), doCache: true }; } catch (e) {} }
  }
  var s = abmLogin_(cfg);
  if (s.ok) cache.put(ABM_CACHE_COOKIES, JSON.stringify(s.cookies), 45 * 60);
  return s;
}

/* ---------- última posição ---------- */

function abmBuscarUltimaPosicaoBruto_(cfg, cookies) {
  var xsrf = cookies["XSRF-TOKEN"] ? decodeURIComponent(cookies["XSRF-TOKEN"]) : "";
  var resp = UrlFetchApp.fetch(cfg.base + "/map/buscaultimaposicao", {
    method: "get", followRedirects: false, muteHttpExceptions: true,
    headers: abmCabecalhos_(cookies, {
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      "X-XSRF-TOKEN": xsrf,
      "Referer": cfg.base + "/map"
    })
  });
  abmJuntarCookies_(cookies, resp);
  return resp;
}

/** Retorna { ok, dados, codigo, texto }. Refaz o login uma vez se a sessão caiu. */
function abmBuscarUltimaPosicao_() {
  var cfg = abmConfig_();
  if (!cfg) return { ok: false, erro: "ABM desligada (sem ABM_USUARIO/ABM_SENHA)" };
  for (var tentativa = 0; tentativa < 2; tentativa++) {
    var s = abmSessao_(cfg, tentativa > 0);
    if (!s.ok) return { ok: false, erro: s.erro, diag: s.diag };
    var r = abmBuscarUltimaPosicaoBruto_(cfg, s.cookies);
    var codigo = r.getResponseCode();
    var texto = r.getContentText();
    var sessaoCaiu = codigo === 401 || codigo === 419 || (codigo >= 300 && codigo < 400) || abmEhTelaDeLogin_(texto);
    if (sessaoCaiu) { CacheService.getScriptCache().remove(ABM_CACHE_COOKIES); continue; }
    var dados = null;
    try { dados = JSON.parse(texto); } catch (e) {}
    return { ok: codigo === 200 && dados !== null, codigo: codigo, dados: dados, texto: texto, diag: s.diag };
  }
  return { ok: false, erro: "sessão da ABM caiu duas vezes seguidas" };
}

/* ---------- ETAPA 1: diagnóstico ---------- */

/** Rode no editor do Apps Script e mande o log (Execução > Registro). */
function testeABM() {
  var cfg = abmConfig_();
  if (!cfg) { Logger.log("Cadastre ABM_USUARIO e ABM_SENHA nas Propriedades do script."); return; }
  CacheService.getScriptCache().remove(ABM_CACHE_COOKIES);

  var s = abmLogin_(cfg);
  Logger.log("LOGIN: " + (s.ok ? "OK" : "FALHOU — " + s.erro));
  Logger.log("  " + (s.diag || ""));
  Logger.log("  cookies recebidos: " + Object.keys(s.cookies || {}).join(", "));
  if (!s.ok) return;
  CacheService.getScriptCache().put(ABM_CACHE_COOKIES, JSON.stringify(s.cookies), 45 * 60);

  var r = abmBuscarUltimaPosicao_();
  Logger.log("MAPA: HTTP " + r.codigo + (r.ok ? " (JSON ok)" : " — " + (r.erro || "resposta não é JSON")));
  var d = r.dados;
  if (d !== null && d !== undefined) {
    var lista = Array.isArray(d) ? d : (d.data || d.dados || d.veiculos || d.posicoes || null);
    Logger.log("  tipo: " + (Array.isArray(d) ? "lista" : "objeto com chaves [" + Object.keys(d).join(", ") + "]"));
    if (Array.isArray(lista)) {
      Logger.log("  veículos: " + lista.length);
      Logger.log("  campos do 1º: " + Object.keys(lista[0] || {}).join(", "));
      Logger.log("  exemplo 1: " + JSON.stringify(lista[0]).slice(0, 800));
      if (lista[1]) Logger.log("  exemplo 2: " + JSON.stringify(lista[1]).slice(0, 800));
    } else {
      Logger.log("  início: " + JSON.stringify(d).slice(0, 1500));
    }
  } else {
    Logger.log("  início da resposta: " + String(r.texto || "").slice(0, 800));
  }
}
