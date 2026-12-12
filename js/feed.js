// Real FY Feed Controller (Supabase posts, post_likes, post_comments + BeReal Telemetry Stamp + Offline Pending Cards)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast, updateOfflineSyncBadge } from './ui.js';
import { offlineQueueService } from './services/offlineQueueService.js';
import { notificationService } from './services/notificationService.js';

const LOCAL_POST_META_KEY = 'trexo_post_meta_v1';

function sanitizeMediaUrl(raw) {
    const url = String(raw || '').trim();
    if (!url) return '';
    if (/^(https?:\/\/|data:image\/(jpeg|jpg|png|webp);base64,)/i.test(url)) {
        return url;
    }
    return '';
}

function extractStoragePathFromPublicUrl(photoUrl) {
    const marker = '/storage/v1/object/public/treximo-photos/';
    const idx = String(photoUrl || '').indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(photoUrl.slice(idx + marker.length).split('?')[0]);
}

function readLocalPostMeta() {
    try {
        const raw = localStorage.getItem(LOCAL_POST_META_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function saveLocalPostMeta(photoUrl, meta) {
    if (!photoUrl) return;
    try {
        const current = readLocalPostMeta();
        current[photoUrl] = meta;
        const keys = Object.keys(current);
        if (keys.length > 50) {
            keys.slice(0, keys.length - 50).forEach((k) => delete current[k]);
        }
        localStorage.setItem(LOCAL_POST_META_KEY, JSON.stringify(current));
    } catch {
        // Ignore quota errors
    }
}

function formatRelativeTime(isoDate) {
    const ts = new Date(isoDate).getTime();
    if (Number.isNaN(ts)) return 'Agora';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Agora';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `Há ${diffMin}m`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `Há ${diffHours}h`;
    const diffDays = Math.floor(diffHours / 24);
    return `Há ${diffDays}d`;
}

function formatLateLabel(lateBySec) {
    const sec = Math.max(0, Math.round(Number(lateBySec) || 0));
    if (sec <= 0) return 'Fora de tempo';
    if (sec < 60) return `Fora de tempo (+${sec}s)`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `Fora de tempo (+${mins}m ${String(rem).padStart(2, '0')}s)`;
}

export function createFeedController({
    supabase,
    getCurrentUser,
    getActiveGroupCode,
    getActiveUserName,
    onOpenReveal
}) {
    const feedScroller = document.getElementById('feedScroller');
    const feedFilterGroupBtn = document.getElementById('feedFilterGroupBtn');
    const feedFilterAllBtn = document.getElementById('feedFilterAllBtn');
    const commentsOverlay = document.getElementById('feedCommentsOverlay');
    const commentsModal = document.getElementById('feedCommentsModal');
    const commentsListEl = document.getElementById('feedCommentsList');
    const commentsCountEl = document.getElementById('feedCommentsCount');
    const commentsCloseBtn = document.getElementById('feedCommentsCloseBtn');
    const commentForm = document.getElementById('feedCommentForm');
    const commentInput = document.getElementById('feedCommentInput');

    let postsCache = [];
    let likedIds = new Set();
    let commentsMap = {};
    let activeCommentPost = null;
    let activeCommentCountEl = null;
    let feedScope = 'all'; // 'all' | 'group'
    let loadSeq = 0;

    function setFeedScope(nextScope) {
        feedScope = nextScope === 'group' ? 'group' : 'all';
        if (feedFilterAllBtn) {
            feedFilterAllBtn.classList.toggle('is-active', feedScope === 'all');
            feedFilterAllBtn.setAttribute('aria-pressed', String(feedScope === 'all'));
        }
        if (feedFilterGroupBtn) {
            feedFilterGroupBtn.classList.toggle('is-active', feedScope === 'group');
            feedFilterGroupBtn.setAttribute('aria-pressed', String(feedScope === 'group'));
        }
        notificationService.impact('light');
        renderCurrentScope();
    }

    if (feedFilterAllBtn) feedFilterAllBtn.addEventListener('click', () => setFeedScope('all'));
    if (feedFilterGroupBtn) feedFilterGroupBtn.addEventListener('click', () => setFeedScope('group'));

    function closeComments() {
        if (commentsModal) commentsModal.classList.remove('is-open');
        if (commentsOverlay) commentsOverlay.classList.remove('is-open');
        activeCommentPost = null;
        activeCommentCountEl = null;
    }

    if (commentsOverlay) commentsOverlay.addEventListener('click', closeComments);
    if (commentsCloseBtn) commentsCloseBtn.addEventListener('click', closeComments);

    function renderCommentsList(comments) {
        if (!commentsListEl) return;
        const list = comments || [];
        if (commentsCountEl) commentsCountEl.textContent = String(list.length);

        commentsListEl.innerHTML = '';
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'comments-empty';
            empty.textContent = 'Sem comentários.';
            commentsListEl.appendChild(empty);
            return;
        }

        list.forEach((c) => {
            const row = document.createElement('div');
            row.className = 'comment-row';

            const avatar = document.createElement('div');
            avatar.className = 'comment-avatar';
            avatar.textContent = String(c.author_name || 'AT')
                .slice(0, 2)
                .toUpperCase();

            const content = document.createElement('div');
            content.className = 'comment-body-wrap';

            const meta = document.createElement('div');
            meta.className = 'comment-meta';
            meta.textContent = `${c.author_name || 'Atleta'} · ${formatRelativeTime(c.created_at)}`;

            const text = document.createElement('div');
            text.className = 'comment-text';
            text.textContent = c.body;

            content.append(meta, text);
            row.append(avatar, content);
            commentsListEl.appendChild(row);
        });
    }

    async function openComments(post, countEl) {
        if (post.isPendingSync) {
            showToast('A foto ainda está a aguardar sincronização.', 2400, 'light');
            return;
        }

        activeCommentPost = post;
        activeCommentCountEl = countEl;

        if (commentsOverlay) commentsOverlay.classList.add('is-open');
        if (commentsModal) commentsModal.classList.add('is-open');

        renderCommentsList(commentsMap[post.id] || []);

        if (supabase) {
            try {
                const { data, error } = await supabase
                    .from('post_comments')
                    .select('id, post_id, author_name, body, created_at')
                    .eq('post_id', post.id)
                    .order('created_at', { ascending: true });

                if (!error && Array.isArray(data)) {
                    commentsMap[post.id] = data;
                    if (activeCommentPost?.id === post.id) {
                        renderCommentsList(data);
                    }
                    if (countEl) countEl.textContent = String(data.length);
                }
            } catch (err) {
                console.warn('Erro ao carregar comentários:', err);
            }
        }
    }

    if (commentForm) {
        commentForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!activeCommentPost || !commentInput || !supabase) return;

            const body = commentInput.value.trim();
            if (!body) return;

            const post = activeCommentPost;
            const uName = getActiveUserName();
            const user = getCurrentUser();

            commentInput.value = '';

            try {
                const { data, error } = await supabase
                    .from('post_comments')
                    .insert([
                        {
                            post_id: post.id,
                            user_id: user?.id || null,
                            author_name: uName,
                            body
                        }
                    ])
                    .select('id, post_id, author_name, body, created_at')
                    .single();

                if (error) throw error;

                const currentList = [...(commentsMap[post.id] || []), data];
                commentsMap[post.id] = currentList;
                renderCommentsList(currentList);
                if (activeCommentCountEl) activeCommentCountEl.textContent = String(currentList.length);
            } catch (err) {
                console.error('Erro ao publicar comentário:', err);
                commentInput.value = body;
                showToast('Não foi possível enviar o comentário.', 2500, 'error');
            }
        });
    }

    function enrichPostWithLocalMeta(post, metaMap = readLocalPostMeta()) {
        const fallback = metaMap[post.photo_url] || {};
        return {
            ...post,
            challenge_prompt: post.challenge_prompt || fallback.challenge_prompt || '',
            is_late: typeof post.is_late === 'boolean' ? post.is_late : Boolean(fallback.is_late),
            late_by_sec: Number(post.late_by_sec ?? fallback.late_by_sec ?? 0) || 0
        };
    }

    function renderCurrentScope() {
        const gCode = getActiveGroupCode();
        const visible =
            feedScope === 'group' && gCode && gCode !== 'NO_GROUP'
                ? postsCache.filter((p) => p.group_code === gCode)
                : postsCache;
        renderVisiblePosts(visible);
    }

    function renderPosts(posts) {
        const metaMap = readLocalPostMeta();
        postsCache = (posts || []).map((p) => enrichPostWithLocalMeta(p, metaMap));
        renderCurrentScope();
    }

    async function deleteOwnPost(post) {
        const ok = window.confirm('Apagar esta foto do feed?');
        if (!ok) return;

        if (post.isPendingSync) {
            await offlineQueueService.remove(post.id);
            const remaining = await offlineQueueService.getCount();
            updateOfflineSyncBadge(remaining, { syncing: false });
            postsCache = postsCache.filter((p) => p.id !== post.id);
            renderCurrentScope();
            showToast('Foto removida da fila.', 2200, 'light');
            return;
        }

        if (!supabase) return;
        try {
            const { error } = await withTimeout(
                supabase.from('posts').delete().eq('id', post.id),
                REQUEST_TIMEOUT_MS,
                'Timeout ao apagar foto.'
            );
            if (error) throw error;

            // Best-effort cleanup of own photo object in Supabase Storage
            const user = getCurrentUser();
            const storagePath = extractStoragePathFromPublicUrl(post.photo_url);
            if (user?.id && storagePath && storagePath.startsWith(`${user.id}/`)) {
                supabase.storage.from('treximo-photos').remove([storagePath]).catch(() => {});
            }

            postsCache = postsCache.filter((p) => p.id !== post.id);
            renderCurrentScope();
            showToast('Foto apagada.', 2200, 'light');
        } catch (err) {
            console.error('Erro ao apagar foto:', err);
            showToast('Não foi possível apagar a foto.', 2800, 'error');
        }
    }

    function renderVisiblePosts(list) {
        if (!feedScroller) return;
        feedScroller.innerHTML = '';

        if (!list || list.length === 0) {
            const emptyWrap = document.createElement('div');
            emptyWrap.className = 'feed-empty-state';

            const title = document.createElement('div');
            title.className = 'feed-empty-title';
            title.textContent = 'SEM FOTOS';

            const desc = document.createElement('p');
            desc.className = 'feed-empty-text';
            desc.textContent =
                feedScope === 'group'
                    ? 'Ainda não há fotos no teu grupo. Tira a primeira no próximo treino.'
                    : 'Ainda não há fotos publicadas. Inicia uma corrida ou tira a primeira foto do grupo.';

            emptyWrap.append(title, desc);
            feedScroller.appendChild(emptyWrap);
            return;
        }

        const currentUser = getCurrentUser();

        list.forEach((post, index) => {
            const isLiked = likedIds.has(post.id);
            const postComments = commentsMap[post.id] || [];
            const canDelete = Boolean(
                post.isPendingSync || (currentUser?.id && post.author_id && post.author_id === currentUser.id)
            );

            const article = document.createElement('article');
            article.className = 'feed-post';
            article.dataset.postId = post.id;

            const bgImg = document.createElement('img');
            bgImg.className = 'feed-post-img';
            const safePhotoUrl = sanitizeMediaUrl(post.photo_url);
            if (safePhotoUrl) bgImg.src = safePhotoUrl;
            bgImg.alt = `Foto de ${post.club_name || post.group_code || 'trexo'}`;
            bgImg.decoding = 'async';
            bgImg.loading = index === 0 ? 'eager' : 'lazy';
            if (index === 0) bgImg.fetchPriority = 'high';

            const burstIcon = document.createElement('div');
            burstIcon.className = 'feed-doubletap-burst';
            burstIcon.setAttribute('aria-hidden', 'true');
            burstIcon.innerHTML = `<svg viewBox="0 0 24 24" width="64" height="64" fill="currentColor"><path d="M12 2c.3 3.2-1.8 5.2-3.4 6.8C7.2 10.2 6 11.6 6 14a6 6 0 0 0 12 0c0-3.7-2.2-7.1-6-12z"/></svg>`;

            let lastTapTs = 0;
            bgImg.addEventListener('click', () => {
                const now = Date.now();
                if (now - lastTapTs < 320) {
                    lastTapTs = 0;
                    burstIcon.classList.remove('is-bursting');
                    void burstIcon.offsetWidth;
                    burstIcon.classList.add('is-bursting');
                    notificationService.impact('light');
                    if (!likedIds.has(post.id)) {
                        toggleLike(post, likeBtn, likeIcon, likeCount);
                    }
                } else {
                    lastTapTs = now;
                }
            });

            const gradient = document.createElement('div');
            gradient.className = 'feed-gradient';

            const clubInfo = document.createElement('div');
            clubInfo.className = 'feed-club-info';

            const avatar = document.createElement('div');
            avatar.className = 'feed-club-avatar';
            avatar.textContent = String(post.club_name || post.group_code || 'TR')
                .slice(0, 2)
                .toUpperCase();

            const clubText = document.createElement('div');
            clubText.className = 'feed-club-text';
            const clubTitle = post.club_name || `Grupo ${post.group_code}`;
            clubText.textContent = `${clubTitle} · ${formatRelativeTime(post.created_at)}`;

            clubInfo.append(avatar, clubText);

            // Top-right authenticity / sync status badges
            const statusStack = document.createElement('div');
            statusStack.className = 'feed-status-stack';

            if (post.isPendingSync) {
                const syncBadge = document.createElement('span');
                syncBadge.className = 'feed-status-pill is-pending';
                syncBadge.textContent = 'Guardado para sincronizar';
                statusStack.appendChild(syncBadge);
            }

            if (post.is_late) {
                const lateBadge = document.createElement('span');
                lateBadge.className = 'feed-status-pill is-late';
                lateBadge.textContent = formatLateLabel(post.late_by_sec);
                statusStack.appendChild(lateBadge);
            }

            // Telemetry & Challenge Stamp
            const stamp = document.createElement('div');
            stamp.className = 'feed-stamp';

            if (post.challenge_prompt) {
                const challengeEl = document.createElement('div');
                challengeEl.className = 'feed-stamp-challenge';
                challengeEl.textContent = post.challenge_prompt;
                stamp.appendChild(challengeEl);
            }

            const stampText = document.createElement('div');
            stampText.className = 'feed-stamp-text';
            const kmNum = Number(post.distance_km);
            const kmText =
                Number.isFinite(kmNum) && kmNum > 0 ? `${kmNum.toFixed(2)} km` : 'TREINO';
            const paceClean = String(post.pace_label || '').trim();
            stampText.textContent =
                paceClean && !paceClean.startsWith('--')
                    ? `${kmText} · ${paceClean}`
                    : kmText;
            stamp.appendChild(stampText);

            const reactions = document.createElement('div');
            reactions.className = 'feed-reactions';

            // Like Button
            const likeBtn = document.createElement('button');
            likeBtn.type = 'button';
            likeBtn.className = `feed-action btn-like${isLiked ? ' is-liked' : ''}`;
            likeBtn.setAttribute('aria-label', 'Gostar');

            const likeIcon = document.createElement('span');
            likeIcon.className = `feed-icon${isLiked ? ' liked' : ''}`;
            likeIcon.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2c.3 3.2-1.8 5.2-3.4 6.8C7.2 10.2 6 11.6 6 14a6 6 0 0 0 12 0c0-3.7-2.2-7.1-6-12z"/></svg>`;

            const likeCount = document.createElement('span');
            likeCount.className = 'feed-action-count';
            likeCount.textContent = String(post.likes_count || 0);

            likeBtn.append(likeIcon, likeCount);
            likeBtn.addEventListener('click', () => toggleLike(post, likeBtn, likeIcon, likeCount));

            // Comments Bottom-Sheet Button
            const commentBtn = document.createElement('button');
            commentBtn.type = 'button';
            commentBtn.className = 'feed-action btn-comment';
            commentBtn.setAttribute('aria-label', 'Comentários');
            commentBtn.innerHTML = `<span class="feed-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg></span><span class="feed-action-count"></span>`;
            const commentCountEl = commentBtn.querySelector('.feed-action-count');
            commentCountEl.textContent = String(postComments.length);
            commentBtn.addEventListener('click', () => openComments(post, commentCountEl));

            // Share / Reveal Story Button
            const shareBtn = document.createElement('button');
            shareBtn.type = 'button';
            shareBtn.className = 'feed-action btn-share';
            shareBtn.setAttribute('aria-label', 'Criar Story');
            shareBtn.innerHTML = `<span class="feed-icon feed-icon-share"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></span>`;
            shareBtn.addEventListener('click', () => {
                onOpenReveal({
                    photoUrl: post.photo_url,
                    tagText: post.challenge_prompt
                        ? `${post.challenge_prompt.toUpperCase()} · ${post.group_code || clubTitle}`
                        : `TREXO · ${post.group_code || clubTitle}`,
                    distanceText: kmText.toUpperCase(),
                    paceText: paceClean ? `PACE: ${paceClean.toUpperCase()}` : ''
                });
            });

            reactions.append(likeBtn, commentBtn, shareBtn);

            if (canDelete) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'feed-action btn-delete';
                delBtn.setAttribute('aria-label', 'Apagar foto');
                delBtn.innerHTML = `<span class="feed-icon feed-icon-delete"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></span>`;
                delBtn.addEventListener('click', () => deleteOwnPost(post));
                reactions.appendChild(delBtn);
            }

            article.append(bgImg, burstIcon, gradient, clubInfo);
            if (statusStack.childElementCount > 0) {
                article.appendChild(statusStack);
            }
            article.append(stamp, reactions);
            feedScroller.appendChild(article);
        });
    }

    async function toggleLike(post, btnEl, iconEl, countEl) {
        if (post.isPendingSync) {
            showToast('Aguarda a sincronização da foto.', 2200, 'light');
            return;
        }
        const user = getCurrentUser();
        if (!user || !supabase) return;

        const wasLiked = likedIds.has(post.id);
        const nextLiked = !wasLiked;
        if (nextLiked) notificationService.impact('light');
        const prevCount = Number(post.likes_count) || 0;
        const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

        if (nextLiked) likedIds.add(post.id);
        else likedIds.delete(post.id);
        post.likes_count = nextCount;
        btnEl.classList.toggle('is-liked', nextLiked);
        iconEl.classList.toggle('liked', nextLiked);
        const svg = iconEl.querySelector('svg');
        if (svg) svg.setAttribute('fill', nextLiked ? 'currentColor' : 'none');
        countEl.textContent = String(nextCount);

        try {
            if (nextLiked) {
                const { error } = await supabase
                    .from('post_likes')
                    .insert([{ post_id: post.id, user_id: user.id }]);
                if (error && error.code !== '23505') throw error;
            } else {
                const { error } = await supabase
                    .from('post_likes')
                    .delete()
                    .eq('post_id', post.id)
                    .eq('user_id', user.id);
                if (error) throw error;
            }
        } catch (err) {
            console.error('Erro ao persistir like:', err);
            if (wasLiked) likedIds.add(post.id);
            else likedIds.delete(post.id);
            post.likes_count = prevCount;
            btnEl.classList.toggle('is-liked', wasLiked);
            iconEl.classList.toggle('liked', wasLiked);
            if (svg) svg.setAttribute('fill', wasLiked ? 'currentColor' : 'none');
            countEl.textContent = String(prevCount);
            showToast('Não foi possível guardar o like.', 2500, 'error');
        }
    }

    async function getPendingAsFeedCards() {
        const queued = await offlineQueueService.getAll();
        return queued.map((item) => ({
            id: item.id,
            group_code: item.groupCode,
            author_name: item.authorName,
            club_name: item.clubName || `Grupo ${item.groupCode}`,
            photo_url: item.dataUrl || '',
            distance_km: item.distanceKm || 0,
            pace_label: item.paceLabel || '',
            challenge_prompt: item.challengeShort || item.challengePrompt || '',
            is_late: Boolean(item.isLate),
            late_by_sec: Number(item.lateBySec) || 0,
            likes_count: 0,
            created_at: item.capturedAt || item.createdAt,
            isPendingSync: true
        }));
    }

    async function load() {
        const myLoadSeq = ++loadSeq;
        const pendingCards = await getPendingAsFeedCards();
        if (myLoadSeq !== loadSeq) return;

        if (!supabase) {
            renderPosts(pendingCards);
            return;
        }

        try {
            const fullSelect =
                'id, author_id, group_code, author_name, club_name, photo_url, distance_km, pace_label, challenge_prompt, is_late, late_by_sec, captured_at, likes_count, created_at';
            const legacySelect =
                'id, author_id, group_code, author_name, club_name, photo_url, distance_km, pace_label, likes_count, created_at';

            let res = await withTimeout(
                supabase
                    .from('posts')
                    .select(fullSelect)
                    .order('created_at', { ascending: false })
                    .limit(20),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar o Feed.'
            );

            // Fallback gracefully if migration 010 columns aren't created yet
            if (res.error && /challenge_prompt|is_late|late_by_sec|captured_at/i.test(res.error.message || '')) {
                res = await withTimeout(
                    supabase
                        .from('posts')
                        .select(legacySelect)
                        .order('created_at', { ascending: false })
                        .limit(20),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao carregar o Feed.'
                );
            }

            if (myLoadSeq !== loadSeq) return;

            const { data: posts, error } = res;
            if (error || !Array.isArray(posts) || posts.length === 0) {
                renderPosts(pendingCards);
                return;
            }

            const user = getCurrentUser();
            const postIds = posts.map((p) => p.id);

            const [likesRes, commentsRes] = await Promise.allSettled([
                user
                    ? supabase
                          .from('post_likes')
                          .select('post_id')
                          .eq('user_id', user.id)
                          .in('post_id', postIds)
                    : Promise.resolve({ data: [] }),
                supabase
                    .from('post_comments')
                    .select('id, post_id, author_name, body, created_at')
                    .in('post_id', postIds)
                    .order('created_at', { ascending: true })
            ]);

            if (myLoadSeq !== loadSeq) return;

            if (likesRes.status === 'fulfilled' && Array.isArray(likesRes.value?.data)) {
                likedIds = new Set(likesRes.value.data.map((l) => l.post_id));
            } else {
                likedIds = new Set();
            }

            commentsMap = {};
            if (
                commentsRes.status === 'fulfilled' &&
                !commentsRes.value?.error &&
                Array.isArray(commentsRes.value?.data)
            ) {
                commentsRes.value.data.forEach((c) => {
                    if (!commentsMap[c.post_id]) commentsMap[c.post_id] = [];
                    commentsMap[c.post_id].push(c);
                });
            }

            renderPosts([...pendingCards, ...posts]);
        } catch (err) {
            if (myLoadSeq !== loadSeq) return;
            console.error('Erro ao carregar o Feed:', err);
            renderPosts(pendingCards);
        }
    }

    async function publishRoulettePost({
        photoUrl,
        groupCode,
        authorName,
        distanceKm = 0,
        paceLabel = '',
        challengePrompt = '',
        isLate = false,
        lateBySec = 0,
        capturedAt = null
    }) {
        if (!photoUrl || !supabase) return;
        const gCode = groupCode || getActiveGroupCode();
        const uName = authorName || getActiveUserName();
        const user = getCurrentUser();

        // Persist telemetry metadata locally too so it renders even before migration 010
        saveLocalPostMeta(photoUrl, {
            challenge_prompt: challengePrompt,
            is_late: Boolean(isLate),
            late_by_sec: Number(lateBySec) || 0
        });

        const baseRow = {
            group_code: gCode,
            author_id: user?.id || null,
            author_name: uName,
            club_name: `Grupo ${gCode}`,
            photo_url: photoUrl,
            distance_km: Number(distanceKm) || 0,
            pace_label: paceLabel || ''
        };

        const extendedRow = {
            ...baseRow,
            challenge_prompt: challengePrompt || null,
            is_late: Boolean(isLate),
            late_by_sec: Number(lateBySec) || 0,
            captured_at: capturedAt || new Date().toISOString()
        };

        const fullSelect =
            'id, author_id, group_code, author_name, club_name, photo_url, distance_km, pace_label, challenge_prompt, is_late, late_by_sec, captured_at, likes_count, created_at';
        const legacySelect =
            'id, author_id, group_code, author_name, club_name, photo_url, distance_km, pace_label, likes_count, created_at';

        let res = await withTimeout(
            supabase.from('posts').insert([extendedRow]).select(fullSelect).single(),
            REQUEST_TIMEOUT_MS,
            'Timeout ao publicar foto no Feed.'
        );

        if (res.error && /challenge_prompt|is_late|late_by_sec|captured_at/i.test(res.error.message || '')) {
            res = await withTimeout(
                supabase.from('posts').insert([baseRow]).select(legacySelect).single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao publicar foto no Feed.'
            );
        }

        if (res.error) throw res.error;

        if (res.data) {
            const enriched = enrichPostWithLocalMeta(res.data);
            const pendingCards = await getPendingAsFeedCards();
            const existingPublished = postsCache.filter((p) => !p.isPendingSync && p.id !== enriched.id);
            renderPosts([...pendingCards, enriched, ...existingPublished]);
        }
    }

    return {
        load,
        publishRoulettePost,
        closeComments
    };
}
