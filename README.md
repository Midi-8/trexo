# tréximo

Aplicação web mobile-first instalável (PWA / SPA) para grupos de corrida sociais, com autenticação, Home 100% dinâmico, check-in por ritmo, painel do capitão em tempo real, roleta fotográfica sincronizada, Feed FY real com likes persistidos, convites por link e gerador de Stories 1080×1920 via Supabase.

## Estrutura do Projeto

```text
treximo/
├── index.html                  # Shell da SPA com todas as views
├── manifest.json               # Manifesto PWA instalável
├── sw.js                       # Service Worker (network-first para shell)
├── assets/
│   └── icon.svg                # Ícone oficial da app
├── css/
│   ├── global.css              # Tokens de design, layout base, splash, toast e reward
│   ├── onboarding.css          # Login, registo, convites e criação/edição de perfil
│   ├── grupo.css               # Ecrã Home dinâmico, streaks e modal de ritmo
│   ├── camera.css              # Câmara da roleta com temporizador, flash e troca de lente
│   ├── reveal.css              # Ecrã de revelação com reações e partilha de Story
│   ├── feed.css                # Feed vertical estilo FY + bottom-sheet de comentários
│   ├── admin.css               # Painel do Capitão, editor de treino e calendário semanal
│   ├── run.css                 # Cronómetro & GPS Run Tracker estilo NRC
│   └── leaderboard.css         # Ranking completo do grupo e conquistas/badges
├── js/
│   ├── app.js                  # Orquestrador principal + Modo Demo
│   ├── supabase.js             # Cliente Supabase, timeouts e helpers de pace
│   ├── ui.js                   # Toasts, vibração/áudio da roleta e registo do SW
│   ├── groups.js               # Convites por link (?group=CODE) e gerador de código
│   ├── home.js                 # Home dinâmico, calendário semanal e top-3 streaks
│   ├── feed.js                 # Feed FY real (posts, likes e comentários)
│   ├── camera.js               # Câmara com baralho de missões, galeria, flip e flash
│   ├── reveal.js               # Ecrã Reveal e gerador de Story PNG (1080×1920)
│   ├── run.js                  # Tracker de corrida GPS em tempo real
│   └── leaderboard.js          # Classificação do grupo e badges desbloqueáveis
└── supabase/
    ├── setup_from_scratch.sql                  # Setup 1-clique para projeto Supabase novo
    └── migrations/
        ├── 001_roles_sessions_rls.sql          # Roles de capitão, datas de treino e RLS
        ├── 002_dynamic_home_feed_invites.sql   # Tabelas trainings, posts e post_likes
        └── 003_comments_schedule_runs.sql      # Tabelas post_comments, group_schedule e runs
```

## Funcionalidades

- **Home 100% Dinâmico**: o Capitão edita o próximo treino (título, hora, local, KM mensais e meta) no Painel do Capitão e o Home atualiza em tempo real, incluindo barra de progresso e top-3 streaks calculados dos check-ins.
- **Feed FY Real**: fotos tiradas na roleta são publicadas automaticamente em `posts`, com likes persistidos em `post_likes` e partilha direta em Story 1080×1920.
- **Convites por Link & Gestão de Grupos**: botão **Convidar** gera links `?group=CODIGO` que pré-preenchem o código automaticamente no registo/onboarding, além do botão **+ Novo** para gerar códigos de grupo únicos.
- **Modo Demo Offline**: botão **"Explorar em Modo Demo"** no ecrã inicial (ou `?demo=1` na URL) para testar todos os fluxos localmente sem precisar de servidor Supabase ativo.
- **Roleta Fotográfica + Story PNG**: alerta háptico/sonoro, câmara com flip/flash e exportação real em 1080×1920 PNG (Web Share API ou download).

## Setup Supabase

- **Projeto novo**: executa [setup_from_scratch.sql](supabase/setup_from_scratch.sql) no SQL Editor do Supabase e atualiza `SUPABASE_URL` e `SUPABASE_KEY` em [js/supabase.js](js/supabase.js).
- **Projeto existente**: executa [001_roles_sessions_rls.sql](supabase/migrations/001_roles_sessions_rls.sql) e [002_dynamic_home_feed_invites.sql](supabase/migrations/002_dynamic_home_feed_invites.sql).

## Desenvolvimento Local

```bash
python -m http.server 8080
```

Abrir `http://localhost:8080` (ou `http://localhost:8080/?demo=1` para entrar diretamente em Modo Demo).
