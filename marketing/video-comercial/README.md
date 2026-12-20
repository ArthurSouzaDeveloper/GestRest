# Vídeo comercial do GestRest (90 s, 1920x1080, 30 fps)

Vídeo de apresentação do GestRest feito **a partir do sistema de verdade**: o painel e o
site rodam localmente com o cardápio real do Rei do Suco e pedidos de demonstração, um
navegador automático faz o pedido pelo celular, aceita na cozinha, conclui, entrega, abre o
Financeiro com a senha, etc., e cada tela é gravada em alta resolução. Depois um motor de
animação próprio monta as cenas (câmera 3D, foco, cursor, contagem dos números reais,
gráficos revelados) e o vídeo é renderizado quadro a quadro.

Nada no vídeo é tela inventada: toda imagem é captura do GestRest. Os valores são de
**dados de demonstração** (o vídeo diz isso no canto da tela) — nenhum número do Rei do Suco.

## Pastas

| Pasta | O que tem |
|---|---|
| `captura/` | Gera os dados de demonstração e grava as telas reais |
| `video/` | Motor de animação (`cenas.js`), página (`index.html`), fonte Geist e o renderizador |
| `audio/` | Trilha instrumental original, sintetizada do zero, com os efeitos sincronizados às animações |
| `locucao.md`, `legendas-locucao.srt` | Texto da locução com tempos, para gravar a voz e legendar |

As telas gravadas (≈17 MB) não ficam no repositório: estão na pasta do projeto, em
`video-comercial/telas/`. Para renderizar, ligue essa pasta em `video/telas`.

## Roteiro

| Tempo | Cena | Telas reais usadas |
|---|---|---|
| 0–5,6 s | Gancho: “Seu restaurante está crescendo. Mas sua gestão está acompanhando?” | recortes rápidos de cozinha, financeiro, auditoria, estoque, avisos de pedido |
| 5,6–12,4 | Logo + Visão geral se montando bloco a bloco | Hoje |
| 12,4–24,4 | Pedido feito no celular → chega na Cozinha → aceitar → fila → concluir → Prontos → entregue | site do cliente, Cozinha |
| 24,4–32,4 | Cardápio: abas, categoria, preço, situação, edição do produto com ingredientes | Cardápio |
| 32,4–42,4 | Estoque (saldo, mínimo, custo, alerta, filtro, extrato) e Custos e CMV | Estoque, Custos e CMV |
| 42,4–52,4 | Financeiro com senha própria: Entrou, Saiu, Sobrou, dia a dia | Financeiro |
| 52,4–62,4 | Relatórios: faturamento, dia a dia, horário, canal, mais vendidos | Relatórios |
| 62,4–70,4 | Equipe com perfis por função + Auditoria | Equipe, Auditoria |
| 70,4–82,4 | Rei do Suco: site real + o pedido #99 passando por Novo → Em preparo → Prontos → Concluídos | site, Cozinha |
| 82,4–90 | Encerramento com logo e espaço livre embaixo para WhatsApp, site e agendamento | — |

## Como refazer

Pré-requisitos no container: Postgres 16 (`/usr/lib/postgresql/16/bin`), `faketime`
(`apt-get install faketime`), Node com Playwright, Python 3 com numpy, ffmpeg.

```sh
# 1. banco local + API + front (ver captura/ e o README do projeto)
#    cardápio real: scripts backend/src/scripts/*-rei-do-suco.ts com --slug=rei-do-suco
python3 captura/gerar_dados_demo.py          # pedidos, estoque, compras, despesas de demonstração
python3 captura/pedidos_ao_vivo.py           # pedidos "em andamento" da noite
pg_dump -h /tmp/pg -U gestrest -Fc gestrest > /tmp/demo.dump

# 2. grava as telas (põe banco e API no relógio de sábado 20:40 em SP)
captura/gravar.sh /tmp/telas

# 3. renderiza (≈12 min com 3 processos)
ln -sfn /tmp/telas video/telas
node video/render.cjs eventos /tmp/eventos.json
python3 audio/trilha.py /tmp/eventos.json /tmp/trilha.wav
node video/render.cjs quadros /tmp/quadros 30 0 90
ffmpeg -framerate 30 -i /tmp/quadros/f%05d.jpg -i /tmp/trilha.wav \
  -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p -movflags +faststart \
  -c:a aac -b:a 192k -shortest gestrest-comercial.mp4
```

Para conferir uma cena sem renderizar tudo: `node video/render.cjs previa /tmp/p 14,21.5,45`.

## O que ficou de fora (precisa ser feito fora daqui)

- **Locução**: não há voz gravada. O texto está em `locucao.md` (≈150 palavras, cabe nos 90 s)
  e já vira legenda pelo `.srt`. Gravar com locutor ou numa ferramenta de voz de qualidade.
- **Trilha**: a trilha é original e livre de direitos, mas sintetizada por código. Para um
  acabamento de agência, trocar por uma trilha licenciada (o vídeo não depende dela; os
  efeitos estão em tempos fixos e podem ser refeitos por cima).
- **CTA**: o encerramento deixa o espaço embaixo da linha azul livre para WhatsApp, site e
  agendamento.
