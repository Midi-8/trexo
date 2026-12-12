// Group Hub Controller: Live Realtime Group Chat + Polls + Weather + Group Details

import { formatPaceFromSeconds, REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { getRoleLabel, isGroupAdminRole, isGroupOwnerRole } from './groups.js';
import { openTrainingMapsUrl } from './home.js';
import { getSavedAvatarConfig, renderAvatarInto } from './profile.js';
import { notificationService } from './services/notificationService.js';
import { showToast } from './ui.js';
import { fetchTrainingWeather } from './weather.js';

const PACE_TRAIN_GROUPS = [
    { key: 'coelho', label: 'Coelho', match: (s) => s.includes('coelho') || s.includes('4:30') },
    { key: 'medio', label: 'Médio', match: (s) => s.includes('médio') || s.includes('medio') || s.includes('5:00') },
    { key: 'social', label: 'Social', match: (s) => s.includes('social') || s.includes('6:30') },
    { key: 'caminhada', label: 'Caminhada', match: (s) => s.includes('caminhada') }
];

const POLL_TEMPLATES = {
    dist: {
        question: 'Qual a distância de hoje?',
        options: ['5 km', '8 km', '10 km', '12+ km']
    },
    spot: {
        question: 'Onde é o ponto de encontro?',
        options: ['Entrada principal', 'Estátua / Praça', 'Cafetaria ao lado']
    },
    coffee: {
        question: 'Café depois do treino?',
        options: ['Sim, vou', 'Só corro hoje', 'Vemos no fim']
    }
};

function getInitials(name) {
    const parts = String(name || 'AT')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0) return 'AT';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatMessageTime(isoDate) {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
}

export function createGroupHubController({
    supabase,
    getCurrentUser,
    getCurrentProfile,
    getGroupInfo,
    getEffectiveRole,
    getActiveGroupCode,
    getActiveUserName,
    getCurrentTraining,
    onInvite,
    onExportIcs,
    onOpenAdmin,
    onSwitchGroup,
    onLeaveGroup,
    onPassTorch,
    onSendCheer
}) {
    const codeBadgeEl = document.getElementById('groupHubCodeBadge');
    const membersCountEl = document.getElementById('groupHubMembersCount');
    const inviteTopBtn = document.getElementById('groupHubInviteBtn');
    const inviteDetailsBtn = document.getElementById('groupDetailsInviteAction');
    const detailsIcsBtn = document.getElementById('groupDetailsIcsBtn');
    const groupManageBtn = document.getElementById('groupManageBtn');
    const switchGroupBtn = document.getElementById('groupSwitchBtn');
    const leaveGroupBtn = document.getElementById('groupLeaveBtn');

    // Sub-tabs
    const tabChatBtn = document.getElementById('groupTabChatBtn');
    const tabDetailsBtn = document.getElementById('groupTabDetailsBtn');
    const chatPanel = document.getElementById('groupChatPanel');
    const detailsPanel = document.getElementById('groupDetailsPanel');

    // Chat & Poll elements
    const pinnedBannerBtn = document.getElementById('groupPinnedBanner');
    const pinnedTextEl = document.getElementById('groupPinnedText');
    const liveRunStripEl = document.getElementById('groupLiveRunStrip');
    const messagesListEl = document.getElementById('groupMessagesList');
    const chatForm = document.getElementById('groupChatForm');
    const chatInput = document.getElementById('groupChatInput');
    const chatSendBtn = document.getElementById('groupChatSendBtn');
    const quickChipBtns = document.querySelectorAll('[data-quick-msg]');

    // Poll creator bottom-sheet
    const openPollBtn = document.getElementById('groupOpenPollBtn');
    const pollOverlay = document.getElementById('groupPollOverlay');
    const pollModal = document.getElementById('groupPollModal');
    const pollCloseBtn = document.getElementById('groupPollCloseBtn');
    const pollForm = document.getElementById('groupPollForm');
    const pollQuestionInput = document.getElementById('pollQuestionInput');
    const pollOptInputs = [
        document.getElementById('pollOpt1'),
        document.getElementById('pollOpt2'),
        document.getElementById('pollOpt3'),
        document.getElementById('pollOpt4')
    ];
    const pollSubmitBtn = document.getElementById('pollSubmitBtn');
    const pollTemplateBtns = document.querySelectorAll('[data-poll-template]');

    // Details elements
    const detailsTitleEl = document.getElementById('groupDetailsTitle');
    const detailsSubEl = document.getElementById('groupDetailsSub');
    const detailsMissionEl = document.getElementById('groupDetailsMission');
    const weatherBoxEl = document.getElementById('groupWeatherBox');
    const confirmedCountEl = document.getElementById('groupDetailsConfirmedCount');
    const confirmedListEl = document.getElementById('groupConfirmedList');
    const scheduleListEl = document.getElementById('groupDetailsScheduleList');
    const membersListEl = document.getElementById('groupMembersList');

    let messages = [];
    let polls = [];
    let pollVotes = [];
    let chatChannel = null;
    let subscribedGroup = '';
    let weatherSeq = 0;
    let loadSeq = 0;

    function openPollModal() {
        if (pollOverlay) {
            pollOverlay.classList.add('is-open');
            pollOverlay.setAttribute('aria-hidden', 'false');
        }
        if (pollModal) {
            pollModal.classList.add('is-open');
            pollModal.setAttribute('aria-hidden', 'false');
        }
    }

    function closePollModal() {
        if (pollModal) {
            pollModal.classList.remove('is-open');
            pollModal.setAttribute('aria-hidden', 'true');
        }
        if (pollOverlay) {
            pollOverlay.classList.remove('is-open');
            pollOverlay.setAttribute('aria-hidden', 'true');
        }
    }

    if (openPollBtn) openPollBtn.addEventListener('click', openPollModal);
    if (pollCloseBtn) pollCloseBtn.addEventListener('click', closePollModal);
    if (pollOverlay) pollOverlay.addEventListener('click', closePollModal);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && pollModal && pollModal.classList.contains('is-open')) {
            closePollModal();
        }
    });

    pollTemplateBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const tpl = POLL_TEMPLATES[btn.dataset.pollTemplate];
            if (!tpl) return;
            if (pollQuestionInput) pollQuestionInput.value = tpl.question;
            pollOptInputs.forEach((input, idx) => {
                if (input) input.value = tpl.options[idx] || '';
            });
        });
    });

    function setSubTab(tab) {
        const isChat = tab === 'chat';
        if (tabChatBtn) {
            tabChatBtn.classList.toggle('is-active', isChat);
            tabChatBtn.setAttribute('aria-selected', String(isChat));
        }
        if (tabDetailsBtn) {
            tabDetailsBtn.classList.toggle('is-active', !isChat);
            tabDetailsBtn.setAttribute('aria-selected', String(!isChat));
        }
        if (chatPanel) chatPanel.classList.toggle('hidden', !isChat);
        if (detailsPanel) detailsPanel.classList.toggle('hidden', isChat);
    }

    if (tabChatBtn) tabChatBtn.addEventListener('click', () => setSubTab('chat'));
    if (tabDetailsBtn) tabDetailsBtn.addEventListener('click', () => setSubTab('details'));
    if (pinnedBannerBtn) pinnedBannerBtn.addEventListener('click', () => setSubTab('details'));
    if (inviteTopBtn) inviteTopBtn.addEventListener('click', onInvite);
    if (inviteDetailsBtn) inviteDetailsBtn.addEventListener('click', onInvite);
    if (detailsIcsBtn) detailsIcsBtn.addEventListener('click', onExportIcs);
    if (groupManageBtn && typeof onOpenAdmin === 'function') {
        groupManageBtn.addEventListener('click', onOpenAdmin);
    }
    if (switchGroupBtn && typeof onSwitchGroup === 'function') {
        switchGroupBtn.addEventListener('click', onSwitchGroup);
    }
    if (leaveGroupBtn && typeof onLeaveGroup === 'function') {
        leaveGroupBtn.addEventListener('click', onLeaveGroup);
    }

    if (detailsSubEl) {
        const triggerDetailsMap = () => {
            if (!detailsSubEl.classList.contains('has-map-link')) return;
            const training = typeof getCurrentTraining === 'function' ? getCurrentTraining() : null;
            if (!training) return;
            notificationService.impact('light');
            openTrainingMapsUrl(training);
        };
        detailsSubEl.addEventListener('click', triggerDetailsMap);
        detailsSubEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                triggerDetailsMap();
            }
        });
    }

    function scrollMessagesToBottom() {
        if (!messagesListEl) return;
        requestAnimationFrame(() => {
            messagesListEl.scrollTop = messagesListEl.scrollHeight;
        });
    }

    function renderLiveRunners(runners) {
        if (!liveRunStripEl) return;
        const list = Array.isArray(runners) ? runners : [];
        liveRunStripEl.innerHTML = '';

        if (list.length === 0) {
            liveRunStripEl.classList.add('hidden');
            return;
        }

        const myId = getCurrentUser()?.id || '';
        list.forEach((r) => {
            const row = document.createElement('div');
            row.className = 'live-runner-row';

            const info = document.createElement('div');
            info.className = 'live-runner-info';

            const dot = document.createElement('span');
            dot.className = 'live-runner-dot';
            dot.setAttribute('aria-hidden', 'true');

            const text = document.createElement('span');
            text.className = 'live-runner-text';
            const firstName = String(r.name || 'Atleta').split(' ')[0];
            text.textContent = `${firstName} · ${Number(r.distanceKm || 0).toFixed(2)} km · ${r.paceLabel || '--:--/km'}`;

            info.append(dot, text);
            row.appendChild(info);

            if (r.userId && r.userId !== myId && typeof onSendCheer === 'function') {
                const cheerBtn = document.createElement('button');
                cheerBtn.type = 'button';
                cheerBtn.className = 'live-cheer-btn';
                cheerBtn.textContent = 'Apoiar';
                cheerBtn.addEventListener('click', async () => {
                    cheerBtn.disabled = true;
                    notificationService.impact('medium');
                    const res = await onSendCheer({ toUserId: r.userId, toName: r.name });
                    if (res?.ok) {
                        showToast(`Apoio enviado para ${firstName}.`, 2200, 'volt');
                    } else if (res?.cooledDown) {
                        showToast(`Aguarda uns segundos antes de enviar outro apoio.`, 2000, 'light');
                    }
                    setTimeout(() => {
                        cheerBtn.disabled = false;
                    }, 1200);
                });
                row.appendChild(cheerBtn);
            }

            liveRunStripEl.appendChild(row);
        });

        liveRunStripEl.classList.remove('hidden');
    }

    function renderWeather(weather) {
        if (!weatherBoxEl) return;
        weatherBoxEl.innerHTML = '';

        if (!weather) {
            weatherBoxEl.classList.add('hidden');
            return;
        }

        const top = document.createElement('div');
        top.className = 'weather-box-top';

        const main = document.createElement('div');
        main.className = 'weather-box-main';
        main.textContent = `${weather.tempC}°C · ${weather.condition}`;

        const meta = document.createElement('span');
        meta.className = 'weather-box-meta';
        meta.textContent = `Vento ${weather.windKmh} km/h · Chuva ${weather.rainProb}%`;

        top.append(main, meta);

        const tip = document.createElement('div');
        tip.className = 'weather-box-tip';
        tip.textContent = `Sugestão: ${weather.gearTip}`;

        weatherBoxEl.append(top, tip);
        weatherBoxEl.classList.remove('hidden');
    }

    function renderTrainingBanner() {
        const training = typeof getCurrentTraining === 'function' ? getCurrentTraining() : null;
        const title = training?.title || '';
        const subtitleParts = [training?.schedule_time, training?.location].filter(Boolean);

        if (pinnedTextEl) {
            pinnedTextEl.textContent = title
                ? [title, ...subtitleParts].join(' · ')
                : 'Sem treino agendado · Toca para ver detalhes';
        }
        if (detailsTitleEl) {
            detailsTitleEl.textContent = title || 'SEM TREINO AGENDADO';
        }
        if (detailsSubEl) {
            const hasMapTarget = Boolean(
                training?.location ||
                    (training?.location_lat != null && training?.location_lng != null)
            );
            detailsSubEl.innerHTML = '';
            const span = document.createElement('span');
            span.textContent =
                subtitleParts.length > 0
                    ? subtitleParts.join(' · ')
                    : 'Sem treino marcado de momento';
            detailsSubEl.appendChild(span);

            if (hasMapTarget) {
                const pin = document.createElement('span');
                pin.className = 'map-pin-inline';
                pin.setAttribute('aria-hidden', 'true');
                pin.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
                detailsSubEl.appendChild(pin);
                detailsSubEl.classList.add('has-map-link');
                detailsSubEl.setAttribute('role', 'button');
                detailsSubEl.setAttribute('tabindex', '0');
                detailsSubEl.setAttribute('title', 'Abrir direções no mapa');
            } else {
                detailsSubEl.classList.remove('has-map-link');
                detailsSubEl.removeAttribute('role');
                detailsSubEl.removeAttribute('tabindex');
                detailsSubEl.removeAttribute('title');
            }
        }
        if (detailsMissionEl) {
            if (training?.mission_text) {
                detailsMissionEl.textContent = `Sugestão de foto: ${training.mission_text}`;
                detailsMissionEl.classList.remove('hidden');
            } else {
                detailsMissionEl.classList.add('hidden');
            }
        }

        if (training?.location || (training?.location_lat != null && training?.location_lng != null)) {
            const seq = ++weatherSeq;
            fetchTrainingWeather({
                location: training.location,
                scheduleTime: training.schedule_time,
                lat: training.location_lat,
                lng: training.location_lng
            }).then((w) => {
                if (seq === weatherSeq) renderWeather(w);
            });
        } else {
            weatherSeq++;
            renderWeather(null);
        }
    }

    function buildMessageElement(msg, user, myName) {
        const isOwn =
            (user?.id && msg.user_id === user.id) ||
            (!msg.user_id && msg.author_name === myName);

        const row = document.createElement('div');
        row.className = `chat-msg-row${isOwn ? ' is-own' : ''}`;

        const avatar = document.createElement('div');
        avatar.className = 'chat-msg-avatar';
        avatar.textContent = getInitials(msg.author_name);

        const col = document.createElement('div');
        col.className = 'chat-msg-col';

        const meta = document.createElement('div');
        meta.className = 'chat-msg-meta';
        const timeLabel = formatMessageTime(msg.created_at);
        meta.textContent = isOwn
            ? timeLabel || 'Agora'
            : `${msg.author_name || 'Atleta'}${timeLabel ? ` · ${timeLabel}` : ''}`;

        const bubble = document.createElement('div');
        bubble.className = 'chat-msg-bubble';
        bubble.textContent = msg.body;

        col.append(meta, bubble);
        row.append(avatar, col);
        return row;
    }

    function buildPollElement(poll, user) {
        const card = document.createElement('article');
        card.className = 'poll-card';

        const head = document.createElement('div');
        head.className = 'poll-card-head';

        const tag = document.createElement('span');
        tag.className = 'poll-card-tag';
        tag.textContent = 'SONDAGEM';

        const author = document.createElement('span');
        author.className = 'poll-card-author';
        const timeLabel = formatMessageTime(poll.created_at);
        author.textContent = `${poll.author_name || 'Atleta'}${timeLabel ? ` · ${timeLabel}` : ''}`;

        head.append(tag, author);

        const question = document.createElement('div');
        question.className = 'poll-card-question';
        question.textContent = poll.question;

        const votesForPoll = pollVotes.filter((v) => v.poll_id === poll.id);
        const totalVotes = votesForPoll.length;
        const myVote = user?.id ? votesForPoll.find((v) => v.user_id === user.id) : null;

        const optionsList = document.createElement('div');
        optionsList.className = 'poll-options-list';

        const opts = Array.isArray(poll.options) ? poll.options : [];
        opts.forEach((optText, idx) => {
            const count = votesForPoll.filter((v) => v.option_index === idx).length;
            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
            const isVoted = myVote && myVote.option_index === idx;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `poll-option-btn${isVoted ? ' is-voted' : ''}`;

            const bar = document.createElement('div');
            bar.className = 'poll-option-bar';
            bar.style.width = `${pct}%`;

            const label = document.createElement('span');
            label.className = 'poll-option-label';
            label.textContent = String(optText);

            const stats = document.createElement('span');
            stats.className = 'poll-option-stats';
            stats.textContent = totalVotes > 0 ? `${pct}% (${count})` : '0';

            btn.append(bar, label, stats);
            btn.addEventListener('click', () => voteOnPoll(poll.id, idx));
            optionsList.appendChild(btn);
        });

        const footer = document.createElement('div');
        footer.className = 'poll-card-footer';
        const totalSpan = document.createElement('span');
        totalSpan.textContent = `${totalVotes} ${totalVotes === 1 ? 'voto' : 'votos'}`;
        const hintSpan = document.createElement('span');
        hintSpan.textContent = myVote ? 'Toca para mudar voto' : 'Toca para votar';
        footer.append(totalSpan, hintSpan);

        card.append(head, question, optionsList, footer);
        return card;
    }

    function renderTimeline() {
        if (!messagesListEl) return;
        messagesListEl.innerHTML = '';

        const timeline = [
            ...messages.map((m) => ({ kind: 'msg', ts: new Date(m.created_at).getTime() || 0, item: m })),
            ...polls.map((p) => ({ kind: 'poll', ts: new Date(p.created_at).getTime() || 0, item: p }))
        ].sort((a, b) => a.ts - b.ts);

        if (timeline.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'chat-empty-state';
            empty.innerHTML = `
                <div class="chat-empty-title">CHAT DO GRUPO</div>
                <p class="chat-empty-text">Sem mensagens ainda. Combina aqui o próximo treino.</p>
            `;
            messagesListEl.appendChild(empty);
            return;
        }

        const user = getCurrentUser();
        const myName = getActiveUserName();

        timeline.forEach((entry) => {
            if (entry.kind === 'poll') {
                messagesListEl.appendChild(buildPollElement(entry.item, user));
            } else {
                messagesListEl.appendChild(buildMessageElement(entry.item, user, myName));
            }
        });

        scrollMessagesToBottom();
    }

    function renderConfirmed(checkins) {
        if (!confirmedListEl) return;
        const list = checkins || [];
        if (confirmedCountEl) confirmedCountEl.textContent = String(list.length);

        confirmedListEl.innerHTML = '';
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'group-list-empty';
            empty.textContent = 'Ainda ninguém fez check-in no próximo treino.';
            confirmedListEl.appendChild(empty);
            return;
        }

        const buckets = new Map();
        list.forEach((c) => {
            const rawPace = String(c.pace || '').toLowerCase();
            const matched = PACE_TRAIN_GROUPS.find((g) => g.match(rawPace));
            const key = matched ? matched.key : 'outro';
            const label = matched ? matched.label : String(c.pace || 'Ritmo livre').split('(')[0].trim();
            if (!buckets.has(key)) buckets.set(key, { key, label, members: [] });
            buckets.get(key).members.push(c);
        });

        const orderedKeys = [...PACE_TRAIN_GROUPS.map((g) => g.key), 'outro'];
        orderedKeys.forEach((key) => {
            const group = buckets.get(key);
            if (!group || group.members.length === 0) return;

            const cluster = document.createElement('div');
            cluster.className = 'group-pace-cluster';

            const head = document.createElement('div');
            head.className = 'group-pace-cluster-head';

            const headLabel = document.createElement('span');
            headLabel.className = 'group-pace-cluster-label';
            headLabel.textContent = group.label;

            const headCount = document.createElement('span');
            headCount.className = 'group-pace-cluster-count';
            headCount.textContent =
                group.members.length === 1 ? '1 corredor' : `${group.members.length} corredores`;

            head.append(headLabel, headCount);
            cluster.appendChild(head);

            group.members.forEach((c) => {
                const row = document.createElement('div');
                row.className = 'group-item-row';

                const left = document.createElement('div');
                left.className = 'group-item-left';

                const avatar = document.createElement('div');
                avatar.className = 'group-item-avatar';
                avatar.textContent = getInitials(c.name);

                const title = document.createElement('div');
                title.className = 'group-item-title';
                title.textContent = c.name || 'Atleta';

                left.append(avatar, title);

                const tag = document.createElement('span');
                tag.className = 'group-item-tag';
                tag.textContent = String(c.pace || 'Ritmo livre').split('(')[0].trim();

                row.append(left, tag);
                cluster.appendChild(row);
            });

            confirmedListEl.appendChild(cluster);
        });
    }

    function renderSchedule(schedule) {
        if (!scheduleListEl) return;
        const list = schedule || [];
        scheduleListEl.innerHTML = '';

        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'group-list-empty';
            empty.textContent = 'Sem treinos semanais configurados.';
            scheduleListEl.appendChild(empty);
            return;
        }

        list.forEach((slot) => {
            const row = document.createElement('div');
            row.className = 'group-item-row';

            const left = document.createElement('div');
            left.className = 'group-item-left';

            const dayBadge = document.createElement('div');
            dayBadge.className = 'group-item-avatar';
            dayBadge.textContent = slot.day_short || 'TR';

            const textWrap = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'group-item-title';
            title.textContent = slot.title || 'Treino';
            const sub = document.createElement('div');
            sub.className = 'group-item-sub';
            sub.textContent = slot.location || '';
            textWrap.append(title, sub);

            left.append(dayBadge, textWrap);

            const timeTag = document.createElement('span');
            timeTag.className = 'group-item-tag';
            timeTag.textContent = slot.schedule_time || '--:--';

            row.append(left, timeTag);
            scheduleListEl.appendChild(row);
        });
    }

    function renderMembers(members) {
        if (!membersListEl) return;
        const list = members || [];
        if (membersCountEl) {
            membersCountEl.textContent = `${list.length} ${list.length === 1 ? 'atleta' : 'atletas'}`;
        }

        membersListEl.innerHTML = '';
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'group-list-empty';
            empty.textContent = 'Convida atletas para se juntarem ao teu grupo.';
            membersListEl.appendChild(empty);
            return;
        }

        const profile = typeof getCurrentProfile === 'function' ? getCurrentProfile() : null;
        const effectiveRole =
            typeof getEffectiveRole === 'function' ? getEffectiveRole() : profile?.role || 'member';
        const isAdmin = isGroupAdminRole(effectiveRole);
        const training = typeof getCurrentTraining === 'function' ? getCurrentTraining() : null;
        const torchHolder = training?.torch_holder_name || '';

        list.forEach((m) => {
            const row = document.createElement('div');
            row.className = 'group-item-row';

            const left = document.createElement('div');
            left.className = 'group-item-left';

            const avatar = document.createElement('div');
            avatar.className = 'group-item-avatar';
            const cfg = getSavedAvatarConfig({ avatar_config: m.avatar_config, avatar_url: m.avatar_url });
            renderAvatarInto(avatar, cfg, m.full_name || 'Atleta');

            const textWrap = document.createElement('div');
            const title = document.createElement('div');
            title.className = 'group-item-title';
            title.textContent = m.full_name || 'Atleta';

            const paceStr = formatPaceFromSeconds(m.pace_avg);
            const sub = document.createElement('div');
            sub.className = 'group-item-sub';
            sub.textContent = [m.athlete_level || 'Atleta', paceStr ? `${paceStr}/km` : '']
                .filter(Boolean)
                .join(' · ');
            textWrap.append(title, sub);

            left.append(avatar, textWrap);

            const actions = document.createElement('div');
            actions.className = 'group-member-actions';

            const hasTorch = Boolean(torchHolder && m.full_name === torchHolder);
            if (hasTorch) {
                const torchTag = document.createElement('span');
                torchTag.className = 'group-torch-tag';
                torchTag.textContent = 'Destaque';
                actions.appendChild(torchTag);
            } else if (isAdmin && typeof onPassTorch === 'function' && m.full_name) {
                const passBtn = document.createElement('button');
                passBtn.type = 'button';
                passBtn.className = 'group-pass-torch-btn';
                passBtn.textContent = 'Destacar';
                passBtn.addEventListener('click', async () => {
                    passBtn.disabled = true;
                    await onPassTorch(m.full_name);
                    passBtn.disabled = false;
                });
                actions.appendChild(passBtn);
            }

            if (isGroupOwnerRole(m.role) || m.role === 'admin') {
                const roleTag = document.createElement('span');
                roleTag.className = 'group-item-tag';
                roleTag.textContent = getRoleLabel(m.role);
                actions.appendChild(roleTag);
            }

            if (actions.childElementCount > 0) {
                row.append(left, actions);
            } else {
                row.append(left);
            }

            membersListEl.appendChild(row);
        });
    }

    function appendMessageIfNew(msg) {
        if (!msg || !msg.id) return;
        if (messages.some((m) => m.id === msg.id)) return;
        messages = [...messages, msg].slice(-100);
        renderTimeline();
    }

    function appendPollIfNew(poll) {
        if (!poll || !poll.id) return;
        if (polls.some((p) => p.id === poll.id)) return;
        polls = [...polls, poll].slice(-30);
        renderTimeline();
    }

    function upsertVoteInState(vote) {
        if (!vote || !vote.poll_id || !vote.user_id) return;
        if (!polls.some((p) => p.id === vote.poll_id)) return;
        const idx = pollVotes.findIndex(
            (v) => v.poll_id === vote.poll_id && v.user_id === vote.user_id
        );
        if (idx >= 0) {
            pollVotes[idx] = { ...pollVotes[idx], ...vote };
        } else {
            pollVotes = [...pollVotes, vote];
        }
        renderTimeline();
    }

    function removeVoteInState(oldVote) {
        if (!oldVote || !oldVote.poll_id || !oldVote.user_id) return;
        pollVotes = pollVotes.filter(
            (v) => !(v.poll_id === oldVote.poll_id && v.user_id === oldVote.user_id)
        );
        renderTimeline();
    }

    function unsubscribeChat() {
        if (chatChannel && supabase) {
            supabase.removeChannel(chatChannel);
            chatChannel = null;
            subscribedGroup = '';
        }
    }

    function subscribeChat(groupCode) {
        if (!supabase || !groupCode || groupCode === 'NO_GROUP') return;
        if (subscribedGroup === groupCode && chatChannel) return;

        unsubscribeChat();
        subscribedGroup = groupCode;

        chatChannel = supabase
            .channel(`public:group_hub:${groupCode}`)
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'group_messages',
                    filter: `group_code=eq.${groupCode}`
                },
                (payload) => {
                    if (payload?.new) appendMessageIfNew(payload.new);
                }
            )
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'group_polls',
                    filter: `group_code=eq.${groupCode}`
                },
                (payload) => {
                    if (payload?.new) appendPollIfNew(payload.new);
                }
            )
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'group_poll_votes' },
                (payload) => {
                    if (payload?.new) upsertVoteInState(payload.new);
                }
            )
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'group_poll_votes' },
                (payload) => {
                    if (payload?.new) upsertVoteInState(payload.new);
                }
            )
            .on(
                'postgres_changes',
                { event: 'DELETE', schema: 'public', table: 'group_poll_votes' },
                (payload) => {
                    if (payload?.old) removeVoteInState(payload.old);
                }
            )
            .subscribe();
    }

    async function voteOnPoll(pollId, optionIndex) {
        const user = getCurrentUser();
        if (!user?.id || !supabase) return;

        notificationService.impact('light');
        const prevVotes = [...pollVotes];
        upsertVoteInState({ poll_id: pollId, user_id: user.id, option_index: optionIndex });

        try {
            const { error } = await supabase
                .from('group_poll_votes')
                .upsert(
                    { poll_id: pollId, user_id: user.id, option_index: optionIndex },
                    { onConflict: 'poll_id,user_id' }
                );
            if (error) throw error;
        } catch (err) {
            console.error('Erro ao registar voto na sondagem:', err);
            pollVotes = prevVotes;
            renderTimeline();
            showToast('Não foi possível registar o voto.', 2500, 'error');
        }
    }

    async function createPoll({ question, options }) {
        if (!supabase) return;
        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP') {
            showToast('Define primeiro um grupo no teu perfil.', 2500, 'error');
            return;
        }

        const user = getCurrentUser();
        const authorName = getActiveUserName();

        if (pollSubmitBtn) {
            pollSubmitBtn.disabled = true;
            pollSubmitBtn.textContent = 'A PUBLICAR...';
        }

        try {
            const { data, error } = await withTimeout(
                supabase
                    .from('group_polls')
                    .insert([
                        {
                            group_code: gCode,
                            user_id: user?.id || null,
                            author_name: authorName,
                            question,
                            options
                        }
                    ])
                    .select('id, group_code, user_id, author_name, question, options, created_at')
                    .single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao publicar sondagem.'
            );

            if (error) throw error;
            if (data) appendPollIfNew(data);

            if (pollForm) pollForm.reset();
            closePollModal();
            showToast('Sondagem publicada.', 2200, 'volt');
        } catch (err) {
            console.error('Erro ao criar sondagem:', err);
            showToast('Não foi possível publicar a sondagem.', 3000, 'error');
        } finally {
            if (pollSubmitBtn) {
                pollSubmitBtn.disabled = false;
                pollSubmitBtn.textContent = 'Publicar Sondagem';
            }
        }
    }

    if (pollForm) {
        pollForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const question = String(pollQuestionInput?.value || '').trim();
            const options = pollOptInputs
                .map((el) => String(el?.value || '').trim())
                .filter(Boolean);

            if (!question) {
                showToast('Escreve a pergunta da sondagem.', 2500, 'error');
                return;
            }
            if (options.length < 2) {
                showToast('Adiciona pelo menos 2 opções.', 2500, 'error');
                return;
            }

            await createPoll({ question, options: options.slice(0, 4) });
        });
    }

    async function sendMessage(rawText) {
        const body = String(rawText || '').trim();
        if (!body || !supabase) return;

        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP') {
            showToast('Define primeiro um grupo no teu perfil.', 2500, 'error');
            return;
        }

        const user = getCurrentUser();
        const authorName = getActiveUserName();

        if (chatSendBtn) chatSendBtn.disabled = true;

        try {
            const { data, error } = await withTimeout(
                supabase
                    .from('group_messages')
                    .insert([
                        {
                            group_code: gCode,
                            user_id: user?.id || null,
                            author_name: authorName,
                            body
                        }
                    ])
                    .select('id, group_code, user_id, author_name, body, created_at')
                    .single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao enviar mensagem.'
            );

            if (error) throw error;
            if (data) appendMessageIfNew(data);
        } catch (err) {
            console.error('Erro ao enviar mensagem no chat:', err);
            showToast('Não foi possível enviar a mensagem.', 3000, 'error');
            if (chatInput && !chatInput.value) chatInput.value = body;
        } finally {
            if (chatSendBtn) chatSendBtn.disabled = false;
        }
    }

    if (chatForm) {
        chatForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!chatInput) return;
            const text = chatInput.value.trim();
            if (!text) return;
            chatInput.value = '';
            await sendMessage(text);
        });
    }

    quickChipBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const msg = btn.dataset.quickMsg;
            if (msg) sendMessage(msg);
        });
    });

    async function load() {
        const gCode = getActiveGroupCode();
        const groupInfo = typeof getGroupInfo === 'function' ? getGroupInfo() : null;
        const role = typeof getEffectiveRole === 'function' ? getEffectiveRole() : 'member';
        if (groupManageBtn) {
            groupManageBtn.classList.toggle('hidden', !isGroupAdminRole(role));
        }
        if (codeBadgeEl) {
            if (groupInfo?.name && gCode && gCode !== 'NO_GROUP') {
                codeBadgeEl.textContent = `${groupInfo.name} · ${gCode}`;
            } else {
                codeBadgeEl.textContent = gCode && gCode !== 'NO_GROUP' ? `GRUPO ${gCode}` : 'SEM GRUPO';
            }
        }
        renderTrainingBanner();

        if (!supabase || !gCode || gCode === 'NO_GROUP') {
            messages = [];
            polls = [];
            pollVotes = [];
            renderTimeline();
            renderConfirmed([]);
            renderSchedule([]);
            renderMembers([]);
            return;
        }

        const myLoadSeq = ++loadSeq;
        subscribeChat(gCode);

        const [msgRes, pollsRes, checkinsRes, scheduleRes, membersRpcRes] = await Promise.allSettled([
            supabase
                .from('group_messages')
                .select('id, group_code, user_id, author_name, body, created_at')
                .eq('group_code', gCode)
                .order('created_at', { ascending: false })
                .limit(80),
            supabase
                .from('group_polls')
                .select('id, group_code, user_id, author_name, question, options, created_at')
                .eq('group_code', gCode)
                .order('created_at', { ascending: false })
                .limit(25),
            supabase.from('checkins').select('name, pace').eq('group_code', gCode),
            supabase
                .from('group_schedule')
                .select('id, day_short, title, schedule_time, location, sort_order')
                .eq('group_code', gCode)
                .order('sort_order', { ascending: true }),
            supabase.rpc('get_group_members')
        ]);

        if (myLoadSeq !== loadSeq || getActiveGroupCode() !== gCode) return;

        messages =
            msgRes.status === 'fulfilled' && !msgRes.value.error && Array.isArray(msgRes.value.data)
                ? [...msgRes.value.data].reverse()
                : [];

        polls =
            pollsRes.status === 'fulfilled' && !pollsRes.value.error && Array.isArray(pollsRes.value.data)
                ? [...pollsRes.value.data].reverse()
                : [];

        pollVotes = [];
        if (polls.length > 0) {
            try {
                const { data: votesData, error: votesErr } = await supabase
                    .from('group_poll_votes')
                    .select('poll_id, user_id, option_index')
                    .in('poll_id', polls.map((p) => p.id));
                if (myLoadSeq !== loadSeq || getActiveGroupCode() !== gCode) return;
                if (!votesErr && Array.isArray(votesData)) {
                    pollVotes = votesData;
                }
            } catch {
                // Ignore if migration 007 hasn't been executed yet
            }
        }

        renderTimeline();

        if (
            checkinsRes.status === 'fulfilled' &&
            !checkinsRes.value.error &&
            Array.isArray(checkinsRes.value.data)
        ) {
            renderConfirmed(checkinsRes.value.data);
        } else {
            renderConfirmed([]);
        }

        if (
            scheduleRes.status === 'fulfilled' &&
            !scheduleRes.value.error &&
            Array.isArray(scheduleRes.value.data)
        ) {
            renderSchedule(scheduleRes.value.data);
        } else {
            renderSchedule([]);
        }

        if (
            membersRpcRes.status === 'fulfilled' &&
            !membersRpcRes.value.error &&
            Array.isArray(membersRpcRes.value.data)
        ) {
            renderMembers(membersRpcRes.value.data);
        } else {
            try {
                const { data, error } = await supabase
                    .from('profiles')
                    .select('id, full_name, athlete_level, pace_avg, role')
                    .eq('current_group_code', gCode);
                renderMembers(!error && Array.isArray(data) ? data : []);
            } catch {
                renderMembers([]);
            }
        }
    }

    return {
        load,
        setSubTab,
        closePollModal,
        renderLiveRunners,
        sendMessage,
        unsubscribe: unsubscribeChat
    };
}
