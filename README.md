# tréximo

Aplicação web mobile-first instalável (PWA / SPA) para grupos de corrida sociais, construída com **Vite + Node.js** e **Supabase**, com autenticação, Home dinâmico, check-in por ritmo, painel do capitão em tempo real, roleta fotográfica sincronizada, Feed FY com likes e comentários persistidos, convites por link, tracker GPS e gerador de Stories 1080×1920.

## Estrutura do Projeto

```text
treximo/
├── index.html                  # Shell da SPA com todas as views
├── package.json                # Scripts e dependências Node.js (Vite + Supabase)
├── vite.config.js              # Configuração do Vite (dev/preview na porta 8080, build em dist/)
├── .env.example                # Variáveis de ambiente opcionais do Supabase
├── public/
│   ├── manifest.json           # Manifesto PWA instalável
│   ├── sw.js                   # Service Worker (network-first para shell)
│   └── assets/                 # Ícones PWA (SVG e PNG 192/512)
├── css/
│   ├── global.css              # Tokens de design, temas Dark/Light, layout base, splash e toast
│   ├── onboarding.css          # Login, registo, convites e criação/edição de perfil
│   ├── grupo.css               # Ecrã Home dinâmico, streaks e modal de ritmo
│   ├── camera.css              # Câmara da roleta com temporizador, flash e troca de lente
│   ├── reveal.css              # Ecrã de revelação com reações, traçado GPS e partilha de Story
│   ├── feed.css                # Feed vertical estilo FY + bottom-sheet de comentários
│   ├── admin.css               # Painel do Capitão, editor de treino e calendário semanal
│   ├── run.css                 # Cronómetro & GPS Run Tracker estilo NRC
│   ├── leaderboard.css         # Ranking completo do grupo e conquistas/badges
│   └── profile.css             # Perfil de atleta, avatares vetoriais, PRs, splits e histórico
├── js/
│   ├── app.js                  # Orquestrador principal
│   ├── supabase.js             # Cliente Supabase (@supabase/supabase-js), timeouts e helpers de pace
│   ├── ui.js                   # Toasts, vibração/áudio da roleta e registo do SW
│   ├── groups.js               # Convites por link (?group=CODE) e gerador de código
│   ├── home.js                 # Home dinâmico, calendário semanal e top-3 streaks
│   ├── feed.js                 # Feed FY real (posts, likes e comentários)
│   ├── camera.js               # Câmara com baralho de missões, galeria, flip e flash
│   ├── reveal.js               # Ecrã Reveal e gerador de Story PNG (1080×1920)
│   ├── run.js                  # Tracker de corrida GPS em tempo real
│   ├── leaderboard.js          # Classificação do grupo e badges desbloqueáveis
│   └── profile.js              # Perfil de atleta, avatares, PRs, splits, gráfico 7 dias e .ics
└── supabase/
    ├── setup_from_scratch.sql                  # Setup 1-clique para projeto Supabase novo
    └── migrations/
        ├── 001_roles_sessions_rls.sql          # Roles de capitão, datas de treino e RLS
        ├── 002_dynamic_home_feed_invites.sql   # Tabelas trainings, posts e post_likes
        ├── 003_comments_schedule_runs.sql      # Tabelas post_comments, group_schedule e runs
        └── 004_profile_prs_avatars_routes.sql  # Avatares, PRs e traçado GPS nas corridas
```

## Setup Supabase

- **Projeto novo**: executa [setup_from_scratch.sql](supabase/setup_from_scratch.sql) no SQL Editor do Supabase.
- **Credenciais**: copia `.env.example` para `.env.local` se quiseres configurar um projeto Supabase próprio (`VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`).

## Desenvolvimento Local (Node.js + Vite)

```bash
npm install
npm run dev
```

Abrir `http://localhost:8080`.

### Build de Produção

```bash
npm run build
npm run preview
```

Os ficheiros otimizados para deploy (GitHub Pages, Vercel, Netlify, etc.) são gerados na pasta `dist/`.
