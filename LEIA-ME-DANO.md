# Dano do carro (colisão estilo jogos antigos)

Ao bater, o carro **amassa de verdade**: deformação localizada e progressiva
por zona (frente, traseira, esquerda, direita), pintura riscada na zona,
capô/porta-malas levantando, portas entortando, vidro trincando e
para-choque soltando e caindo no chão — no espírito dos Forza Motorsport /
Horizon antigos. Elegante, sem virar piada: toquinho leve não faz nada,
dano forte só em batida forte.

## Como funciona

- **Onde bateu importa.** A física (`src/core.js`) registra o contato mais
  forte do passo (normal + ponto local) em `veh.impactInfo`; o tráfego
  (`src/mods/traffic.js`) faz o mesmo nas batidas com NPCs. O sistema de
  dano (`Damage` em `src/main.js`) classifica a zona pelo ponto/normal e
  aumenta o dano dela conforme a velocidade do impacto (abaixo de
  ~2,2 m/s, nada; a partir daí, progressivo até ~15 m/s).
- **Amassado no shader** (`VS_CAR` em `src/render.js`): os vértices da zona
  afundam para dentro com um leve "buckle" para cima e ruído de amassado;
  o fragmento escurece/dessatura a pintura na zona (arranhão). Vale para
  qualquer carro, mesmo sem peças separáveis.
- **Peças separáveis** (quando o modelo tem, ver `LEIA-ME-CATALOGO-CARROS.md`):
  - `bonnet` (capô) levanta e usa a versão `_dam` em dano frontal médio/forte;
  - `boot` (porta-malas/tampa) idem atrás;
  - `door_lf/rf/lr/rr` ganham a versão `_dam` e abrem um pouco em impacto
    lateral forte;
  - `wing_lf/rf` (para-lamas) trocam para `_dam`;
  - `windscreen` trinca (`_dam`) em dano frontal forte ou capotamento;
  - `bump_front`/`bump_rear`: primeiro entortam e pendem; em impacto forte
    naquela extremidade **soltam e caem no chão** (física simples: caem,
    quicam uma vez e ficam no mundo por ~50 s).
- **Fumaça** leve do motor quando a frente passa de ~62% de dano.
- **HUD**: indicador "DANO" com 4 barrinhas (frente/traseira/esquerda/
  direita) aparece quando há dano.
- **Reparo**: tecla **V**, ou botão "Reparar dano" na garagem. Restaura
  tudo: amassado, peças caídas voltam, vidro e pintura inteiros. Trocar de
  carro também começa inteiro.

## O que cada modelo atual permitiu

| Carro | Peças separáveis | Versões `_dam` |
|---|---|---|
| Dodge Challenger R/T | capô, porta-malas, portas, para-lamas, para-choques, para-brisa | todas |
| Abarth 595 SS 1968 | capô, tampa do motor, portas, para-choques | todas |
| Ford F-150 Raptor | capô, tampa da caçamba, portas, para-choques, para-brisa | nenhuma (mod sem dano customizado) — o amassado/arranhão do shader e o para-choque caindo simulam o resto |

Carros antigos do repo (formato GLB via `tools/add_car.py`, sem `parts` no
`car.json`) recebem o amassado/arranhão do shader normalmente; só não têm
peças que levantam/caem.
