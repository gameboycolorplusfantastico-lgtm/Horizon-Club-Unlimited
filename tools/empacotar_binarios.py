#!/usr/bin/env python3
"""Empacota arquivos binarios para subir pelo GitHub sem upload manual.

Gera um .zip com os caminhos dados (relativos a raiz do repo) e fatia o
base64 dele em zips-base64/<nome>.zip.b64.partNNN (512 KB por parte).
Ao commitar/pushar essas partes, o workflow "Binarios via base64"
(.github/workflows/binarios-base64.yml) remonta, extrai nos caminhos
certos, apaga as partes e commita o resultado. Ver LEIA-ME-BINARIOS.md.

Uso:
  python3 tools/empacotar_binarios.py carros-novos assets/cars/meu-carro
  python3 tools/empacotar_binarios.py carros-novos assets/cars/a assets/cars/b
"""
import base64, os, sys, zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
PART = 512 * 1024

def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    nome = sys.argv[1].removesuffix('.zip')
    arquivos = []
    for alvo in sys.argv[2:]:
        caminho = os.path.join(ROOT, alvo)
        if os.path.isdir(caminho):
            for dp, _dn, fn in os.walk(caminho):
                arquivos += [os.path.join(dp, f) for f in sorted(fn)]
        elif os.path.isfile(caminho):
            arquivos.append(caminho)
        else:
            sys.exit('nao existe: %s' % alvo)
    import io
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in arquivos:
            z.write(f, os.path.relpath(f, ROOT))
    dados = buf.getvalue()
    b64 = base64.b64encode(dados).decode()
    saida = os.path.join(ROOT, 'zips-base64')
    os.makedirs(saida, exist_ok=True)
    # limpa partes antigas do mesmo nome
    for f in os.listdir(saida):
        if f.startswith(nome + '.zip.b64.part'):
            os.remove(os.path.join(saida, f))
    n = 0
    for i in range(0, len(b64), PART):
        n += 1
        with open(os.path.join(saida, '%s.zip.b64.part%03d' % (nome, n)), 'w') as fh:
            fh.write(b64[i:i + PART] + '\n')
    # gatilho do robo: qualquer mudanca em tools/specs_manual.json dispara o
    # workflow que roda processar_novos_carros.py. Alterna a quebra de linha
    # final (nao muda o JSON) para o push sempre incluir esse arquivo.
    specs = os.path.join(ROOT, 'tools', 'specs_manual.json')
    if os.path.exists(specs):
        conteudo = open(specs, encoding='utf-8').read()
        open(specs, 'w', encoding='utf-8').write(
            conteudo[:-1] if conteudo.endswith('\n') else conteudo + '\n')
    print('%d arquivos -> zip %.2f MB -> %d partes em zips-base64/ (%.2f MB de texto)'
          % (len(arquivos), len(dados) / 1e6, n, len(b64) / 1e6))
    print('Agora commite/pushe zips-base64/ + tools/specs_manual.json — o robo faz o resto.')

if __name__ == '__main__':
    main()
