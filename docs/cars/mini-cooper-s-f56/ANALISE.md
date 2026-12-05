# Analise: Mini Cooper S

*Gerado automaticamente por tools/cars/addcar.py*

## Dimensoes
- Comprimento 3.85 m | largura 1.93 m | altura 1.42 m
- Entre-eixos 2.496 m | bitola 1.481 m | raio do pneu 0.311 m
- Escala de unidade aplicada: 99.84046345938832 | eixo girado 90: False | frente invertida: False

## Rodas
- 4 rodas detectadas por geometria (cilindros: diametro/largura/altura do chao), 1363 ilhas de malha analisadas.
- Pneu x aro separados por raio: 7036 tris de pneu (borracha fosca) + 10208 de aro (liga metalica). Veja `roda.png` (azul = aro, vermelho = pneu).
- Pinças de freio ficam no corpo (nao giram com a roda).

## Luzes e vidros
| Material | Tipo | Motivo |
|---|---|---|
| CalliperGloss | - | - |
| phong3 | - | - |
| Base | - | - |
| Coloured | - | - |
| Paint | - | - |
| carP_2 | - | - |
| Window | nolight | vidro/lente sem luz propria |
| red_glass | brake | vidro vermelho na traseira |
| glass_light | nolight | vidro/lente sem luz propria |
| Grille2A | - | - |
| Grille4A | - | - |
| Grille5A | - | - |
| InteriorTillingColourZoneA | - | - |
| BadgeA | nolight | nome de peca que nao acende |
| ManufacturerPlateA | nolight | nome de peca que nao acende |
| Grille1A | - | - |
| Grille3A | - | - |
| InteriorA | - | - |
| LightA | lamp | atlas de luzes cobrindo frente e traseira (shader separa) |

## Pintura
- **Carroceria**: material `Paint` (20.0% da area)
- **Teto**: material `carP_2` (4.3% da area)

## Geometria
- Triangulos: corpo 98020 + rodas 17244 | vertices 92139 | prims 29
- Removido por estar escondido: SMini_CooperSElite_2014EngineA_Material1 (13186 triangulos)
- car.wasm 2.2 MB + texturas 0.3 MB
- Verificacao do binario (erro de caixa): 5e-05 m

## Notas
- EngineA: transparencia real mantida (blend)
- InteriorTillingColourZoneA: metal 0.56 -> 0.12 (plastico/tecido)
- BadgeA: alfa binario (recorte) -> mask
- InteriorA: alfa binario (recorte) -> mask
- InteriorA: metal 0.66 -> 0.12 (plastico/tecido)

## Licenca / credito do modelo
```
{
 "author": "Ddiaz Design (https://sketchfab.com/ddiaz-design)",
 "license": "CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)",
 "source": "https://sketchfab.com/3d-models/2014-mini-cooper-s-f56-bec89391257c426d824a8b0434bbcf6b",
 "title": "2014 Mini Cooper S (F56)"
}
```

## Entrada em cars.json
```json
{
 "id": "mini-cooper-s-f56",
 "dir": "mini-cooper-s-f56",
 "name": "Mini Cooper S",
 "brand": "MINI",
 "class": "Hot hatch",
 "specs": "2.0 turbo 4 cilindros · 192 cv",
 "scale": 1.2,
 "realH": 1.42,
 "params": {
  "mass": 1200,
  "susp": "sport",
  "fwd": true,
  "torque": [
   [
    0,
    98
   ],
   [
    850,
    140
   ],
   [
    840,
    238
   ],
   [
    1400,
    280
   ],
   [
    3200,
    277
   ],
   [
    5000,
    273
   ],
   [
    6550,
    164
   ],
   [
    6800,
    0
   ]
  ],
  "rpmMax": 6800,
  "rpmCut": 6550,
  "idle": 850
 },
 "paint": {
  "zones": [
   {
    "name": "Carroceria",
    "mats": [
     "Paint"
    ]
   },
   {
    "name": "Teto",
    "mats": [
     "carP_2"
    ]
   }
  ],
  "colors": [
   {
    "name": "Chili Red",
    "hex": "#b3121f"
   },
   {
    "name": "Pepper White",
    "hex": "#f2f2f0"
   },
   {
    "name": "Midnight Black",
    "hex": "#0d0e10"
   },
   {
    "name": "Moonwalk Grey",
    "hex": "#8e9296"
   },
   {
    "name": "British Racing Green",
    "hex": "#12392a"
   },
   {
    "name": "Electric Blue",
    "hex": "#1e6fd0"
   },
   {
    "name": "Volcanic Orange",
    "hex": "#e2571c"
   }
  ]
 },
 "cyl": 4,
 "v2": true,
 "year": 2014,
 "bytes": 2491154
}
```