# Piloto — GPS pelo celular do motorista (Traccar Client)

Para veículo de transbordo que não tem Eclipse. O celular do motorista manda a
posição para o projeto Supabase **GRF-Monitoramento-GPS** (organização pessoal,
separada do Portal de Veículos). A torre lê essas posições **só quando a placa
não responde no Eclipse**, e elas entram no mesmo fluxo: saída, chegada no PA,
parada, mapa e Histórico.

## Peças

| Onde | O quê |
|---|---|
| Supabase `zcwdphnwchowyjqrjjiq` | tabela `posicoes_celular` (30 dias), tabela `config_gps` (tokens), função `posicao` |
| `funcao-posicao/` | código da função publicada (`index.ts`, `parse.ts`) |
| `TorreControleGRF.gs` | `buscarEventosCelular_()` + 2 linhas no fim de `buscarEventosPlaca_()` |

A função tem dois endereços, com o token no caminho:

- `…/functions/v1/posicao/<token_envio>` — o app manda a posição (formato OsmAnd ou JSON)
- `…/functions/v1/posicao/<token_leitura>?placas=AAA1A11&horas=36` — a torre lê

Os tokens ficam na tabela `config_gps` (não neste repositório). Para trocar um
token: `update config_gps set valor = encode(extensions.gen_random_bytes(16),'hex') where nome = 'token_envio';`
e reconfigurar os celulares (ou a Propriedade do script, no caso do de leitura).

## Ligar na torre

Propriedades do script:

- `CELULAR_GPS_URL` = `https://zcwdphnwchowyjqrjjiq.supabase.co/functions/v1/posicao`
- `CELULAR_GPS_TOKEN` = token de leitura

Sem essas duas, o piloto fica desligado e o script se comporta exatamente como antes.

## App no celular (Traccar Client)

- **Device identifier:** a placa, sem traço (ex.: `KVP4J14`)
- **Server URL:** `https://zcwdphnwchowyjqrjjiq.supabase.co/functions/v1/posicao/<token_envio>`
- **Location accuracy:** High · **Frequency:** 60 · **Distance/Angle:** 0
- **Offline buffering:** ligado
- Android: localização "Permitir o tempo todo" e desligar a economia de bateria para o app.

No Status GPS da Programação a posição aparece como "Em Movimento (celular)" ou
"Parado (celular)".
