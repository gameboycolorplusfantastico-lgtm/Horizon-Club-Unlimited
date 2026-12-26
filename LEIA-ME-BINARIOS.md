# Binários sem upload manual (base64 + Action)

Algumas ferramentas de push só sobem **texto** (não sobem `car.wasm`, texturas,
`thumb.png` etc.). Para não depender de upload manual no site do GitHub, o repo
tem um caminho automático:

```
arquivos binários ──tools/empacotar_binarios.py──▶ zips-base64/<nome>.zip.b64.part001...
        │  (commit/push das partes, que são texto)
        ▼
workflow "Binarios via base64" (.github/workflows/binarios-base64.yml)
        remonta o zip → extrai nos caminhos certos → apaga as partes → commita
```

## Como usar (próximos carros / binários)

```bash
python3 tools/empacotar_binarios.py carros-novos assets/cars/meu-carro-novo
git add zips-base64 && git commit -m "Binarios do carro novo" && git push
```

- Pode passar várias pastas/arquivos de uma vez; os caminhos dentro do zip são
  relativos à raiz do repo, então a extração cai exatamente onde deve.
- As partes têm 512 KB de texto cada. Um pacote de ~4 MB vira ~11 partes.
- A Action roda na branch que recebeu o push, extrai com as mesmas proteções do
  robô "Descompactar ZIP" (`.github/`, `.git/`, `zips/` e `zips-base64/` nunca são
  escritos pelo conteúdo do zip) e commita o resultado removendo o payload.
- Sem loop: ela só roda quando há arquivo em `zips-base64/`, e o commit dela
  remove esses arquivos.
- Se algo der errado, o log fica na aba **Actions** do GitHub
  ("Binarios via base64") e as partes continuam no repo para tentar de novo
  (dá para rodar manualmente em Actions → Run workflow).

## Alternativas que continuam valendo

- Upload manual de `.zip` na pasta `zips/` → robô "Descompactar ZIP" extrai.
- Carro novo a partir de `.glb` na pasta `novos-carros/` → robô
  "Adicionar carro a partir de GLB" empacota e cadastra sozinho.
