# tréximo

Aplicação web mobile-first instalável (PWA / SPA) para grupos de corrida sociais, construída com **Vite + Node.js** e **Supabase**, com autenticação, criação/entrada em grupos com papéis (**Criador**, **Admin**, **Corredor**), 3 páginas principais (`FY` · `INÍCIO` · `GRUPO`), check-in por ritmo, chat e sondagens em tempo real, meteorologia, gestão do grupo, roleta fotográfica, tracker GPS com áudio/GPX, gestor de ténis e Stories 1080×1920.

## Estrutura do Projeto

```text
treximo/
├── index.html                  # Shell da SPA com todas as views
├── package.json                # Scripts e dependências Node.js (Vite, Supabase, QRCode)
├── vite.config.js              # Configuração do Vite (dev/preview na porta 8080, build em dist/)
├── capacitor.config.json       # Configuração Capacitor (appId pt.midi8.treximo, Android/iOS)
├── android/                    # Projeto nativo Android gerado pelo Capacitor
├── .env.example                # Variáveis de ambiente opcionais do Supabase
├── public/
│   ├── manifest.json           # Manifesto PWA instalável
│   ├── sw.js                   # Service Worker (network-first para shell)
│   └── assets/                 # Logo, favicons e ícones PWA
├── css/
│   ├── global.css              # Tokens MIDI8 (Modo Claro default + Modo Escuro), layout e modais
│   ├── onboarding.css          # Login, registo, perfil inicial e ecrã Entrar/Criar grupo
│   ├── grupo.css               # Ecrã Início fixo (100dvh), distâncias, assíduos e dock inferior
│   ├── group-hub.css           # Ecrã Grupo: Chat ao vivo, sondagens, corredores ao vivo e detalhes
│   ├── camera.css              # Câmara da roleta com temporizador, flash e troca de lente
│   ├── reveal.css              # Ecrã de revelação com traçado GPS e partilha de Story
│   ├── feed.css                # Feed vertical FY + comentários
│   ├── admin.css               # Gestão do Grupo (abas Treino, Calendário e Corredores)
│   ├── run.css                 # Cronómetro & GPS Run Tracker (wake lock, segurar p/ terminar)
│   ├── leaderboard.css         # Ranking do grupo e conquistas
│   └── profile.css             # Perfil, avatares/foto da galeria, recordes, ténis e histórico GPX
├── js/
│   ├── app.js                  # Orquestrador principal, router de auth, grupos e gestão
│   ├── supabase.js             # Cliente Supabase (@supabase/supabase-js), timeouts e helpers de pace
│   ├── ui.js                   # Toasts, alertas de roleta e registo do SW
│   ├── groups.js               # Convites (?group=CODE), códigos e helpers de papéis
│   ├── invite-modal.js         # Modal de convite com QR Code e cartão 9:16
│   ├── home.js                 # Início dinâmico, calendário semanal, destaque e assíduos
│   ├── group-hub.js            # Chat Realtime, sondagens, meteorologia e detalhes do grupo
│   ├── weather.js              # Previsão meteorológica Open-Meteo e sugestão de equipamento
│   ├── feed.js                 # Feed FY (posts, gostos e comentários)
│   ├── camera.js               # Câmara BeReal com desafios, contagem decrescente e fila offline
│   ├── reveal.js               # Ecrã Reveal e gerador de Story PNG (1080×1920)
│   ├── run.js                  # Tracker GPS, alerta BeReal (30%–75%), Wake Lock, splits e GPX
│   ├── live-run.js             # Presence/Broadcast Realtime ("Em corrida agora" + apoio ao vivo)
│   ├── leaderboard.js          # Classificação do grupo e conquistas
│   ├── profile.js              # Perfil, avatares + foto, dados físicos opcionais, recordes e ténis
│   └── services/               # Camada desacoplada do DOM (ligada aos plugins Capacitor)
│       ├── nativeService.js    # Ponte Capacitor (StatusBar, Deep Links OAuth e botão Back)
│       ├── geoService.js       # @capacitor/geolocation + fallback Web GPS e Haversine
│       ├── cameraService.js    # @capacitor/camera + fallback Web stream/galeria e compressão
│       ├── timerService.js     # Motor de desafios BeReal, agendamento 30%–75% e countdown 01:00
│       ├── notificationService.js # @capacitor/haptics + @capacitor/local-notifications + fallback Web
│       └── offlineQueueService.js # Fila persistente em IndexedDB + reenvio automático online
└── supabase/
    ├── setup_from_scratch.sql                  # Setup 1-clique completo para projeto Supabase novo
    └── migrations/
        ├── 001_roles_sessions_rls.sql          # Papéis iniciais, datas de treino e RLS
        ├── 002_dynamic_home_feed_invites.sql   # Tabelas trainings, posts e post_likes
        ├── 003_comments_schedule_runs.sql      # Tabelas post_comments, group_schedule e runs
        ├── 004_profile_prs_avatars_routes.sql  # Avatares, PRs e traçado GPS nas corridas
        ├── 005_group_chat_and_members.sql      # Chat ao vivo do grupo e listagem de membros
        ├── 006_security_hardening.sql          # Reforço de RLS, RPCs seguras e isolamento de Storage
        ├── 007_group_polls.sql                 # Sondagens ao vivo no chat do grupo
        ├── 008_torch_shoes_splits.sql          # Destaque semanal, gestor de ténis e splits
        ├── 009_groups_roles_and_management.sql # Grupos, criação/entrada e permissões Criador/Admin
        └── 010_bereal_telemetry_and_optional_body.sql # Telemetria BeReal no feed e altura/peso opcionais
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

## App Nativa (Capacitor — Android & iOS)

O projeto inclui `@capacitor/core`, `@capacitor/android`, `@capacitor/ios` e 6 plugins nativos (`app`, `camera`, `geolocation`, `haptics`, `local-notifications`, `status-bar`), todos com fallback automático no browser.

```bash
# Compilar web + sincronizar plataformas nativas
npm run cap:sync

# Compilar, sincronizar e abrir no Android Studio
npm run cap:android

# Num Mac com Xcode: adicionar e abrir iOS
npm run cap:add:ios
npm run cap:ios
```

> **Login Google em app nativa:** adiciona `pt.midi8.treximo://auth-callback` em **Supabase → Authentication → URL Configuration → Redirect URLs**.
