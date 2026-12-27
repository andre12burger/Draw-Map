# GEMINI.md — Draw-Map (Porte M)

Leia [AGENTS.md](AGENTS.md) e [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) antes de editar código.
Memória viva no Obsidian: `SecondBrain/20-projects/draw-map/draw-map.md`.

## Regras Rápidas

- Mantenha ES Modules zero-build no frontend e proxy Express no backend (Node 22+).
- Perfil padrão `Walking` (`foot`); zero emojis na UI; sem `innerHTML`; timeout em todo `fetch()`.
- Rode `npm run lint && npm run format:check && npm test && npm run test:e2e` após alterar código.
- Não edite `.github/workflows/ci.yml` sem escopo explícito de workflows.
