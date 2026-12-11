# tréximo

Aplicação web mobile-first instalável (PWA / SPA) para grupos de corrida sociais, com autenticação, check-in por ritmo, painel do capitão em tempo real, roleta fotográfica sincronizada e gerador de Stories 1080×1920 via Supabase.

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
│   ├── onboarding.css          # Login, registo e criação/edição de perfil
│   ├── grupo.css               # Ecrã principal do grupo, streaks e modal de ritmo
│   ├── camera.css              # Câmara da roleta com temporizador, flash e troca de lente
│   ├── reveal.css              # Ecrã de revelação com reações e partilha de Story
│   ├── feed.css                # Feed vertical estilo FY (scroll-snap)
│   └── admin.css               # Painel do Capitão com distribuição de ritmos e roleta
├── js/
│   ├── app.js                  # Orquestrador principal (ES Module)
│   ├── supabase.js             # Cliente Supabase, timeouts e helpers de pace
│   ├── ui.js                   # Toasts, vibração/áudio da roleta e registo do SW
│   ├── camera.js               # Controlo de câmara, flip, flash, compressão e upload
│   └── reveal.js               # Ecrã Reveal e gerador de Story PNG (1080×1920)
└── supabase/
    └── migrations/
        └── 001_roles_sessions_rls.sql  # Migração opcional: role de capitão, datas e RLS
```

## Funcionalidades

- **Autenticação & Perfil Editável**: Login/registo por email e password ou Google OAuth (Supabase Auth), preenchimento inicial de perfil e edição posterior/troca de grupo diretamente pelo badge do grupo no ecrã Home.
- **Check-in de Treino**: Seleção de ritmo (`Coelho`, `Médio`, `Social`, `Caminhada`) sincronizada com a tabela `checkins` do Supabase.
- **Painel do Capitão**: Estatísticas em tempo real por ritmo e disparo da roleta aleatória entre os membros confirmados do grupo (suporta `role = 'captain'` automaticamente após correr a migração SQL).
- **Roleta Fotográfica (Realtime + Alerta)**: O atleta sorteado recebe vibração + alerta sonoro e acesso imediato à câmara com contagem decrescente, flash e troca de lente; a foto é enviada para o Supabase Storage e aparece automaticamente a todo o grupo e no topo do Feed FY.
- **Story Reveal (1080×1920)**: Ecrã de revelação com reações animadas e geração de imagem vertical pronta para Instagram (partilha nativa via Web Share API ou download direto em PNG).
- **PWA Instalável**: Manifesto, ícone vetorial e Service Worker que ignora chamadas Supabase e mantém a app rápida.

## Tabelas & Storage Supabase

- `profiles`: `id`, `full_name`, `avatar_url`, `username`, `height_cm`, `weight_kg`, `pace_avg` (segundos), `athlete_level`, `current_group_code` (e opcionalmente `role`)
- `checkins`: `group_code`, `name`, `pace`
- `roulette_spins`: `group_code` (único), `chosen_name`, `photo_url`
- Storage bucket público: `treximo-photos`

Para ativar controlo de acesso por papel de capitão e Row Level Security (RLS), executa [001_roles_sessions_rls.sql](supabase/migrations/001_roles_sessions_rls.sql) no SQL Editor do Supabase.

## Desenvolvimento Local

Como a app usa ES Modules (`type="module"`) e Service Worker, serve a pasta raiz através de um servidor HTTP local (ex.: `http://localhost:8080`):

```bash
python -m http.server 8080
```

Em `localhost` (ou com `?dev=1` na URL), fica visível o botão `Dev: Force Alarm` para testar diretamente o fluxo da câmara.
