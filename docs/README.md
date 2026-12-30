# Documentação do Draw Map

Mapa de entrada da documentação técnica e funcional do **Draw Map**. Tudo aqui foi escrito para que qualquer pessoa — mesmo sem ler função por função do código — entenda o que o projeto faz, como é estruturado, qual matemática sustenta cada ferramenta e como operar ou estender o sistema.

## Navegação por perfil

| Quero entender…                                                   | Arquivo                                                                      |
| :---------------------------------------------------------------- | :--------------------------------------------------------------------------- |
| Todas as ferramentas, fluxos e atalhos na prática                 | [Guia de Ferramentas (`tools-guide.md`)](tools-guide.md)                     |
| Camadas do sistema, fluxo de dados, estado e resiliência          | [Arquitetura (`architecture.md`)](architecture.md)                           |
| Fórmulas, algoritmos e engenharia por trás dos recursos           | [Algoritmos e Matemática (`algorithms-and-math.md`)](algorithms-and-math.md) |
| Endpoints `/api/*`, variáveis `.env`, Cloudflare Workers e testes | [API, Deploy e Operação (`api-and-deployment.md`)](api-and-deployment.md)    |
| Padrões visuais e tokens de UI                                    | [DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md)                                      |
| Histórico de entregas                                             | [CHANGELOG.md](../CHANGELOG.md)                                              |

## Princípios do projeto

- **Custo operacional \$0:** frontend estático zero-build + borda Cloudflare Workers (sem banco de dados e sem cartão de crédito).
- **Zero dependências críticas em CDN:** Leaflet local em `public/vendor/`, fonte Geist local e ícones/bandeiras em SVG inline.
- **Honestidade técnica:** quando uma API pública (ex.: Overpass, Openverse ou perfis BRouter) tem limitação real, a interface e os docs informam o motivo e oferecem alternativa local.
- **Privacidade por padrão:** nenhuma conta obrigatória; rotas ficam no `localStorage` do navegador ou em URL compartilhável.
