# GestRest

## Texto da interface

**Nunca escrever frase de apoio explicativa ou publicitária na interface.** Regra do
Arthur (02/12/2026), vale para todo o sistema: painel e site do cliente.

Não pode:
- Slogan ou promessa ("Da cozinha à mesa, em tempo real.").
- Subtítulo que descreve o que a tela faz ("Tudo que a equipe fez no sistema, por
  período, ação e pessoa", "Vendas do período, pelo dinheiro que entrou de fato").
- Texto de ajuda embaixo do título explicando a tela.

Pode:
- O título da tela sozinho.
- Subtítulo que mostra **dado real**: contagem, data, situação ("12 produtos · 9 à
  venda agora", "3 de 10 ocupadas", "quarta-feira, 3 de dezembro").
- Rótulo curto de campo e mensagem de erro.

Na prática, `PageHeader` recebe `subtitle` só quando o conteúdo vem dos dados.
