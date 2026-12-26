# Binários sem upload manual (base64 + robô existente)

Algumas ferramentas de push só sobem **texto** (não sobem `car.wasm`, texturas,
`thumb.png` etc.), e o app de integração também não consegue criar arquivos em
`.github/workflows/`. Então, em vez de um workflow novo, o caminho usa o robô
que já existe ("Adicionar carro a partir de GLB", que roda
`tools/processar_novos_carros.py` e commita tudo no fim):

```
arquivos binários ──tools/empacotar_binarios.py──▶ zips-base64/<nome>.zip.b64.part001...
        │  (push das partes + tools/specs_manual.json, que é o gatilho do robô)
        ▼
processar_novos_carros.py → extrair_binarios_base64()
        remonta o zip → extrai nos caminhos certos → apaga as partes
        ▼
o próprio workflow commita o resultado na mesma branch
```

## Como usar (próximos carros / binários)

```bash
python3 tools/empacotar_binarios.py carros-novos assets/cars/meu-carro-novo
git add zips-base64 tools/specs_manual.json
git commit -m "Binarios do carro novo" && git push
```

- Pode passar várias pastas/arquivos de uma vez; os caminhos dentro do zip são
  relativos à raiz do repo, então a extração cai exatamente onde deve.
- As partes têm 512 KB de texto cada. Um pacote de ~4 MB vira ~11 partes.
- O script também alterna a quebra de linha final de `tools/specs_manual.json`
  (sem mudar o JSON) só para o push disparar o robô.
- A extração tem as mesmas proteções do robô "Descompactar ZIP" (`.github/`,
  `.git/`, `zips/` e `zips-base64/` nunca são escritos pelo conteúdo do zip).
- Sem loop: depois de extrair, as partes são apagadas e o commit do robô não
  contém payload novo.
- Se algo der errado, o log fica na aba **Actions** do GitHub
  ("Adicionar carro a partir de GLB") e as partes continuam no repo para
  tentar de novo.

## Alternativas que continuam valendo

- Upload manual de `.zip` na pasta `zips/` → robô "Descompactar ZIP" extrai.
- Carro novo a partir de `.glb` na pasta `novos-carros/` → o mesmo robô
  empacota e cadastra sozinho.
