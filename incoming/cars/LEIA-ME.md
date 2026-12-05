# Como adicionar um carro
1. Coloque aqui o arquivo `.glb` (ex.: `audi_s5.glb`). Opcional: um `.json` com o MESMO nome (veja `tools/cars/exemplo-metadados.json`) com nome, marca, specs, massa, tracao (`fwd`/`awd`), curva de torque e cores oficiais.
2. Faca commit/push. O workflow "Adicionar carro" converte sozinho e cria:
   - `assets/cars/<id>/` com `car.json`, `car.wasm` e `tex/` (modelo + texturas do carro)
   - `docs/cars/<id>/ANALISE.md` (relatorio: rodas, farois, lanternas, vidros, pintura) + `vistas.png` + `roda.png`
3. Os carros antigos ficam `"blocked": true` em `assets/cars/cars.json` (nao carregam nem baixam). Para apagar de vez: `python3 tools/cars/addcar.py --purge-blocked`.
Requisitos do modelo: GLB sem compressao Draco; 4 rodas como geometria separada do corpo (eixo ao longo de X). Escala, eixos e frente sao detectados sozinhos.
