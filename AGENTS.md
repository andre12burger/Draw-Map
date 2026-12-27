# AGENTS.md — Draw-Map (Porte M)

Memória viva no Obsidian: `SecondBrain/20-projects/draw-map/draw-map.md`.
Guia visual único: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) · Visão técnica: [README.md](README.md).

## Invariantes

- Arquitetura: frontend estático **zero-build ES Modules** (Leaflet local em `public/vendor/`) + proxy Express (Node 22+).
- Perfil padrão: **`Walking` (`foot`)**. Não persistir pilha de Undo no `LocalStorage`.
- UI: **zero emojis** (somente SVG inline Lucide), tokens de `DESIGN_SYSTEM.md`, sem `innerHTML` com dados dinâmicos.
- Rede: todo `fetch()` deve ter timeout explícito (`AbortSignal.timeout`); backend usa `server/lib/logger.js` (JSON estruturado).
- Segurança/CI: não commitar `.env`/`.firebaserc`/`repomix-output.*`; **não** editar `.github/workflows/ci.yml` sem escopo de workflows.

## Portão Obrigatório

```bash
npm run lint && npm run format:check && npm test && npm run test:e2e
```
