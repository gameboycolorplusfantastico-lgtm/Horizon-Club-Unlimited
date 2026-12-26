# Progresso (sessão com Nike) — pasta de trabalho: /home/claude/hcu (cópia do repo)
Pedidos: [1] scale +30% (x1.3/1.2) FEITO em cars.json | [2] menu in-game estilo Forza Horizon 2 | [3] física: mola/amortecedor, presets off-road | [4] NPCs/rotas/postes | [5] minimapa/radar melhor.
Build: python3 tools/build.py ; entregar zip + (opcional) publicar.
[3] FÍSICA FEITA (SUSP em core.js, susp em cars.json, tools/test_susp.js 0 falhas). Próximo: [4] NPCs/postes, [5] minimapa, [2] menu.
[4] FEITO: tools/auditar_mundo.js, corrigir_postes.js (props.json corrigido), corrigir_trafego.js (y das faixas), traffic.js cola NPC no chão (Traffic.world). Pendente: [5] minimapa/radar, [2] menu in-game, build.py, zip, teste playwright.
[5] minimapa reescrito (main.js drawMinimap); falta teste visual
[2] menu pausa FH2 criado (src/mods/pause_fh.js/.css + template p-pause); index.html compilado. Falta: teste visual playwright (tools/pw_pausa.js), zip, entrega.
TUDO FEITO; zip entregue. Próximos possíveis: faixas com parede (89), checagem visual dos postes.

## [6] CIRCUITOS MARIO KART DS (pedido em 2026-11-28)
Zips extraídos em /home/claude/mk/<Pista>/ (OBJ+MTL+PNG; *_V.obj = versão visual, sem _V = outra; *_bg/Skybox = céu). 19-20 pistas.
Plano: tools/pack_obj.py (OBJ -> assets/tracks/<id>/track.json+track.wasm+tex, mesmo formato do city) ; escala automática pela largura da pista (~12 m);
largada na linha de largada (material "start"/heurística); colisão por material (água/lava/parede/grama); seletor "Pistas" no hub/pausa; efeitos de água; teste node + playwright.
[6] feito: tools/pistas/{objlib.py,preview.py,tracks.json}. Falta: pack_obj.py (empacotar), engine (loadTrack, surf gelo/boost, waterY, sky mesh, env), UI hub/pausa, testes.
[6] pack_obj.py OK: 20 pistas em assets/tracks/ (minimapas conferidos, escala/largada auto). Falta engine: core.js (Track cat, surf 4 gelo/5 boost, WATER_Y dinamico), render.js (Sky mesh, water flag), main.js setMap(id), UI (aba Pistas na pausa + tile Mapa no hub), build+teste.
[6] CONCLUIDO (2026-11-29): engine+UI+testes das 20 pistas. Tile "Mapa" no hub (cicla) e aba "Pistas" na pausa; build.py nao pre-carrega assets/tracks (baixa sob demanda).
  Corrigido: render.js loadCity (order antes das texturas), spawn em cruzamento (figure-8/airship) e agua rasa (koopa). Respingos de agua (main.js). Testes: tools/pw_pistas.js, pw_diag.js, pw_grid.js.
  Pendente (refino): ajustar luz/neblina por pista (airship muito azul), Koopa Beach largada lenta, boost pads sem teste visual, heading do spawn em pistas sem linha de largada (figure-8).
  Reempacotar: python3 tools/pistas/pack_obj.py /home/claude/mk [ids] ; depois python3 tools/build.py
[6b] +3 pistas (Yoshi Falls, Wario Stadium, Waluigi Pinball) em tracks.json/assets/tracks; waterY = nivel mais baixo de agua. Total 23.
[6c] 2026-11-29: colisao em grades/barreiras via tracks.json 'solid'; largada via 'start' (material da placa Mario Kart/xadrez; along=-normal da placa); recuo 7m ate achar pista. start removido em figure-8/frappe/wario/waluigi (sem placa confiavel -> auto). Pendente: airship camera colada na parede na largada; koopa arranque lento; personagem/sair do carro DESCARTADO a pedido do usuario.
[6d] find_start: varias faixas xadrez -> agrupa e usa a faixa que cruza a pista (ignora zebras laterais); foco = placa Mario Kart (tracks.json start). off de largada so recua se achar cela de pista.
[6e] 2026-11-30: Yoshi start (lambert301 + start_uv), solid Yoshi (lambert300/272); paredes invisiveis (cat 'Wall', make_bounds no pack; 'nobound' em rainbow/sky-garden/airship/waluigi); radar: bandeira de largada, contorno nas pistas, zoom menor em pista. Ferramentas: tools/pistas/where.py, pw_bounds.js. Pendente: placas de largada nas pistas sem deteccao (airship, mushroom, shroom, figure-8, frappe, wario, waluigi).
[6f] 2026-11-30: start Wario (lambert329 flat + start_uv .6-.85), Waluigi (pin_flag1 + start_near [-5,-150,25]); figure-8 testado e revertido p/ auto (checker lateral no cruzamento). tracks.json ganhou start_near. Sem placa identificada: airship, mushroom, shroom (kan1 = so placas de curva), frappe, figure-8.
[6g] 2026-11-30: tools/pistas/gates.py acha portico suspenso sobre a pista; largada ok em airship (lambert376), figure-8 (lambert233), frappe (test_lambert220) via start+start_near. Falta: mushroom-bridge e shroom-ridge (sem portico detectado).
[6h] 2026-11-30: Waluigi largada real = portico MARIO KART no fim da rampa (62,165); solid waluigi +kanban1/2,b_glass,center1; solid shroom nr_128_256/nr_64_512; fix NaN em find_start.
[6i] 2026-12-01: auditoria geral: peach-gardens largada pela placa mariokart (start_near); luigi-circuit com refine (yaw pela direcao da pista); demais conferidos (dk, mansion, baby-park, bowser, donut, koopa, choco, mario-circuit-1, gba) sem mudanca.

## [7] CARROS NOVOS + DANO + GARAGEM FH4 + RADAR (2026-12-26, pedido do Matheus)
- Mini Cooper fora do catalogo (pasta mantida). Entram Abarth 595 SS 1968 (Classic), Dodge Challenger R/T 2013 (Muscle) e Ford F-150 Raptor 2017 (Pickup), convertidos dos mods GTA SA com tools/dff2car.py (novo: DFF/TXD -> car.json/car.wasm/tex, pecas separaveis + _dam, simplificacao p/ ~65k tris).
- Catalogo data-driven ultra detalhado em assets/cars/cars.json (marca/modelo/ano/categoria/specs reais/stats/PI/preco/fisica) — LEIA-ME-CATALOGO-CARROS.md. Garagem nova estilo FH4 (src/mods/garage_fh4.js/.css, menu_fh2 removido): marca A-Z, filtro categoria/marca, busca, ordenacao, ficha completa, pintura, reparar.
- Dano estilo antigo — LEIA-ME-DANO.md: amassado por zona no shader + arranhao, capo/portas/porta-malas, vidro trincado, para-choque solta e cai, fumaca, HUD de dano, reparo tecla V/garagem. core.js registra impactInfo; fwd agora funciona.
- Radar: maior, zoom manual (Z), rota tracejada ate o destino, marcador de casa, recorte nitido da imagem, anel estilo FH.
- Testado headless (swiftshader): 3 carros renderizam/dirigem (0-100: Abarth ~19s, Challenger ~6,0s, Raptor ~6,7s), garagem troca de carro, Esc fecha, pausa, reparo, mobile. 404s restantes: assets/audio/engine/*.json (fallback Engine_Sim, pre-existente).

- Auditoria de menus (15 itens): corrigidos Enter no mapa fechando o mapa, comandos vazando dos menus para o jogo, Q/E trocando aba atras da garagem, pausa reabrindo na aba antiga, Start nas Opcoes, selecao da tela de largada, botoes mortos do hub, toast invisivel nos menus, abas do hub cortadas no celular, Enter segurado atravessando telas, Tab bloqueado, A marcando destino ao abrir o mapa, falha de pista fechando a pausa, F no mapa + fullscreen, fs-btn duplicado.
