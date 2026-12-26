# Catálogo de carros (data-driven)

Todos os carros jogáveis estão em **`assets/cars/cars.json`**, na lista `cars`.
A garagem (estilo Forza Horizon 4, `src/mods/garage_fh4.js`) monta a tela
sozinha a partir desse arquivo: agrupa por **marca em ordem alfabética**,
mostra filtro por **categoria** e por marca, busca por nome e ordenação
(marca, classe/PI, potência, ano). **Adicionar um carro novo = colocar a pasta
do modelo em `assets/cars/<id>/` + uma entrada no catálogo.** Se for uma
Ferrari, a seção "Ferrari" aparece sozinha no lugar alfabético dela.

Categorias simplificadas (não é a lista gigante do FH4):
`Supercar`, `Sport`, `Muscle`, `Sedan`, `Hatchback`, `SUV`, `Pickup`,
`Classic`, `Off-Road`. Só aparecem no filtro as que têm carro.

## Exemplo de entrada (ultra detalhado)

```json
{
  "id": "ferrari-458-italia",
  "dir": "ferrari-458-italia",
  "brand": "Ferrari",
  "model": "458 Italia",
  "name": "Ferrari 458 Italia",
  "year": 2013,
  "category": "Supercar",
  "class": "Supercar",
  "country": "Itália",
  "drivetrain": "RWD",
  "gearbox": "Automático 7 marchas",
  "engine": "4.5 V8 aspirado",
  "powerHp": 570,
  "torqueNm": 540,
  "weightKg": 1485,
  "zeroTo100": 3.4,
  "topSpeedKmh": 325,
  "lengthM": 4.53, "widthM": 1.94, "heightM": 1.21, "wheelbaseM": 2.65,
  "priceCr": 280000,
  "specs": "4.5 V8 · 570 hp · tração traseira",
  "scale": 1.211,
  "realH": 1.21,
  "cyl": 8,
  "stats": { "speed": 8.6, "handling": 8.4, "accel": 8.8, "launch": 7.9, "braking": 8.6, "offroad": 2.4 },
  "pi": 812,
  "piClass": "S2",
  "paint": { "zones": [{ "name": "Carroceria", "mats": ["Paint"] }],
             "colors": [{ "name": "Rosso Corsa", "hex": "#c8102e" }] },
  "params": { "mass": 1485, "susp": "super", "mu": 1.38, "vMax": 90,
              "gears": [0, 3.08, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69], "final": 4.44,
              "torque": [[0,0],[1000,300],[4000,500],[6000,540],[9000,430]] },
  "bytes": 2500000
}
```

Campos:

- **Identidade**: `id`/`dir` (pasta em `assets/cars/`), `brand`, `model`,
  `name`, `year`, `category` (+ `class` igual, por compatibilidade), `country`.
- **Ficha real**: `drivetrain` (`FWD`/`RWD`/`AWD`), `gearbox`, `engine`,
  `powerHp`, `torqueNm`, `weightKg`, `zeroTo100` (s, pode ser `null`),
  `topSpeedKmh`, dimensões `lengthM/widthM/heightM/wheelbaseM`, `priceCr`
  (preço em CR, para uma futura loja), `specs` (linha curta exibida).
- **Jogo**: `stats` 0–10 (`speed`, `handling`, `accel`, `launch`, `braking`,
  `offroad`), `pi`/`piClass` (`D C B A S1 S2 X`). Se faltarem, a garagem
  estima a partir de `params`.
- **Modelo**: `scale` = comprimento real / 4,49 × 1,2 (convenção do projeto:
  carros ~20% maiores que o real), `realH` = altura real (m), `cyl` = cilindros
  (som do motor), `bytes` = tamanho da pasta (barra de download).
- **Pintura**: `paint.zones` (materiais chamados `Paint`/`Paint2` no
  `car.json`) e `paint.colors` (cores oficiais).
- **Física**: `params` — ver README ("Física por carro"). `fwd: true` =
  tração dianteira, `awd: true` = integral, padrão = traseira.

## Carros atuais (2026-12-26)

| Marca | Modelo | Ano | Categoria | Origem do modelo |
|---|---|---|---|---|
| Abarth | 595 SS | 1968 | Classic | mod GTA SA (`manana.dff`) |
| Dodge | Challenger R/T | 2013 | Muscle | mod GTA SA (`hermes.dff`, variante RT) |
| Ford | F-150 Raptor | 2017 | Pickup | mod GTA SA mobile (`yosemite.dff`) |

O Mini Cooper S saiu do catálogo (pedido do Matheus); a pasta
`assets/cars/mini-cooper-s-f56/` continua no repo, é só recolocar a entrada
no `cars.json` para ele voltar. Quem tinha o Mini salvo abre no primeiro
carro do catálogo, sem quebrar.

## Converter um mod de GTA San Andreas (.dff/.txd)

```bash
python3 tools/dff2car.py carro.dff carro.txd --id meu-carro --length 4.8 --paint "#c8102e"
# texturas soltas em PNG (mods mobile): --tex-dir pasta/
# cor secundaria nas rodas: --paint2-dark ; variante do mod: --variant rt
```

Gera `assets/cars/<id>/car.json + car.wasm + tex/`, preservando as peças
separáveis do modelo (`bonnet`, `boot`, `door_*`, `bump_*`, `wing_*`,
`windscreen`, com as versões `_dam` quando o mod tem) — é o que alimenta o
dano visual (ver `LEIA-ME-DANO.md`). Modelos pesados são simplificados para
~65 mil triângulos (`--max-tris`). Depois é só adicionar a entrada no
catálogo e rodar `python3 tools/build.py`. A foto da garagem é
`assets/cars/<id>/thumb.png` (se não existir, o jogo captura do modelo 3D
na primeira vez que o carro é usado).
