/**
 * ABM_Coletor.gs — Torre de Controle GRF
 * Puxa as posições do portal ABM (ssl.m3risk.com.br) e grava na aba "ABM".
 *
 * Como funciona: a página /map já traz todos os veículos num array JS
 * `posicoes = [...]` embutido no HTML. O coletor faz login, baixa /map
 * e extrai esse array — não depende de ler a tabela.
 *
 * Configurar (Projeto > Propriedades do script):
 *   ABM_USER  = seu login
 *   ABM_PASS  = sua senha
 *   ABM_HORAS_SEM_SINAL = 6   (opcional; acima disso marca "SEM SINAL")
 *
 * ATENÇÃO: os nomes dos campos do formulário de login (LOGIN_FIELDS)
 * são suposição — confirme na tela de login da ABM antes de rodar.
 */

const ABM_BASE = 'https://ssl.m3risk.com.br';
const ABM_ABA = 'ABM';
const LOGIN_FIELDS = { user: 'email', pass: 'password' }; // <- conferir

function coletarABM() {
  const props = PropertiesService.getScriptProperties();
  const cookies = abmLogin_(props.getProperty('ABM_USER'), props.getProperty('ABM_PASS'));

  const resp = UrlFetchApp.fetch(ABM_BASE + '/map', {
    headers: { Cookie: cookies }, followRedirects: true, muteHttpExceptions: true
  });
  const html = resp.getContentText();
  const posicoes = extrairPosicoes_(html);
  if (!posicoes) throw new Error('Array "posicoes" não encontrado — login falhou ou o site mudou. HTTP ' + resp.getResponseCode());

  const horasLimite = Number(props.getProperty('ABM_HORAS_SEM_SINAL') || 6);
  const agora = new Date();

  // Mesma placa aparece em vários clientes: fica só a posição mais recente
  const porPlaca = {};
  posicoes.forEach(p => {
    const placa = String(p.placa || '').toUpperCase().trim();
    if (!placa) return;
    if (!porPlaca[placa] || p.dataposicao > porPlaca[placa].dataposicao) porPlaca[placa] = p;
  });

  const linhas = Object.keys(porPlaca).sort().map(placa => {
    const p = porPlaca[placa];
    const dt = parseData_(p.dataposicao);
    const horas = dt ? (agora - dt) / 36e5 : null;
    const macro = p.macro || {};
    return [
      placa, p.empresa || '', p.tecnologia || '', p.serial || '',
      dt || '', horas == null ? '' : Math.round(horas * 10) / 10,
      horas != null && horas > horasLimite ? 'SEM SINAL' : 'OK',
      p.ignicao === 'S' ? 'Ligado' : 'Desligado',
      Number(p.velocidade) || 0, p.latitude, p.longitude,
      p.referencia || '', p.cidade || '', p.estado || '',
      p.area_risco || '', macro.msg || '', parseData_(macro.dataposicao) || '',
      p.motorista || '', p.odometro || '', agora
    ];
  });

  const cab = ['Placa','Empresa','Tecnologia','Serial','DataPosicao','HorasSemPosicao','StatusSinal',
               'Ignicao','Velocidade','Lat','Lng','Referencia','Cidade','UF','AreaRisco',
               'UltimaMacro','DataMacro','Motorista','Odometro','ColetadoEm'];

  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(ABM_ABA) || ss.insertSheet(ABM_ABA);
  sh.clearContents();
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
  if (linhas.length) sh.getRange(2, 1, linhas.length, cab.length).setValues(linhas);
  Logger.log('ABM: %s registros brutos → %s placas únicas', posicoes.length, linhas.length);

  // Histórico para a torre (ABM_Envio.gs). Falha aqui não atrapalha a aba ABM.
  try { enviarABMParaTorre_(porPlaca); } catch (e) { Logger.log('ABM → torre: ' + e.message); }
}

function abmLogin_(user, pass) {
  if (!user || !pass) throw new Error('Defina ABM_USER e ABM_PASS nas propriedades do script.');
  const jar = {};
  const guardar = r => {
    let sc = r.getAllHeaders()['Set-Cookie'];
    if (!sc) return;
    (Array.isArray(sc) ? sc : [sc]).forEach(c => {
      const kv = c.split(';')[0]; const i = kv.indexOf('=');
      jar[kv.slice(0, i).trim()] = kv.slice(i + 1);
    });
  };
  const cookieStr = () => Object.keys(jar).map(k => k + '=' + jar[k]).join('; ');

  // 1) página de login: cookies iniciais + token do formulário (se houver)
  const r1 = UrlFetchApp.fetch(ABM_BASE + '/login', { muteHttpExceptions: true, followRedirects: false });
  guardar(r1);
  const tok = (r1.getContentText().match(/name=["']_token["']\s+value=["']([^"']+)/) || [])[1];

  // 2) POST de login
  const payload = {};
  payload[LOGIN_FIELDS.user] = user;
  payload[LOGIN_FIELDS.pass] = pass;
  if (tok) payload._token = tok;
  const r2 = UrlFetchApp.fetch(ABM_BASE + '/login', {
    method: 'post', payload: payload, headers: { Cookie: cookieStr() },
    followRedirects: false, muteHttpExceptions: true
  });
  guardar(r2);
  if ([200, 302].indexOf(r2.getResponseCode()) < 0) throw new Error('Login ABM HTTP ' + r2.getResponseCode());
  return cookieStr();
}

function extrairPosicoes_(html) {
  const i = html.search(/posicoes\s*=\s*\[/);
  if (i < 0) return null;
  const ini = html.indexOf('[', i);
  // varre até fechar o colchete, respeitando strings
  let nivel = 0, emStr = false, esc = false;
  for (let j = ini; j < html.length; j++) {
    const c = html[j];
    if (emStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') emStr = false; continue; }
    if (c === '"') emStr = true;
    else if (c === '[') nivel++;
    else if (c === ']' && --nivel === 0) return JSON.parse(html.slice(ini, j + 1));
  }
  return null;
}

function parseData_(s) {
  if (!s) return null;
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** Gatilho a cada 5 min (rode uma vez). */
function instalarGatilhoABM() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'coletarABM')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('coletarABM').timeBased().everyMinutes(5).create();
}
