// Real FY Feed Controller (Supabase posts, post_likes, post_comments + Demo fallback)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_POSTS_KEY = 'treximo_demo_posts';
const LOCAL_LIKES_KEY = 'treximo_demo_likes';
const LOCAL_COMMENTS_KEY = 'treximo_demo_comments';

const STARTER_POSTS = [
    {
        id: 'starter-1',
        group_code: 'MONSANTO',
        club_name: 'Monsanto Runners',
        author_name: 'Monsanto Runners',
        photo_url:
            'https://images.unsplash.com/photo-1552674605-15cff6f030cc?q=75&w=900&auto=format&fit=crop',
        distance_km: 10.2,
        pace_label: '4:50/KM',
        likes_count: 124,
        created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
        isStarter: true
    },
    {
        id: 'starter-2',
        group_code: 'NIGHTOWLS',
        club_name: 'Night Owls',
        author_name: 'Night Owls',
        photo_url:
            'https://images.unsplash.com/photo-1571008887538-b36bb32f4571?q=75&w=900&auto=format&fit=crop',
        distance_km: 5.0,
        pace_label: '5:15/KM',
        likes_count: 89,
        created_at: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
        isStarter: true
    }
];

const DEFAULT_COMMENTS = {
    'starter-1': [
        {
            id: 'c-1',
            author_name: 'Ana Silva',
            body: 'Ritmo absurdo hoje em Monsanto!',
            created_at: new Date(Date.now() - 3600 * 1000).toISOString()
        },
        {
            id: 'c-2',
            author_name: 'Rui Costa',
            body: 'Na quinta voltamos a rebentar o pace.',
            created_at: new Date(Date.now() - 1800 * 1000).toISOString()
        }
    ],
    'starter-2': [
        {
            id: 'c-3',
            author_name: 'Inês Ferreira',
            body: 'Melhor grupo noturno de Lisboa!',
            created_at: new Date(Date.now() - 7200 * 1000).toISOString()
        }
    ]
};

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

function readLocalPosts() {
    try {
        const raw = localStorage.getItem(LOCAL_POSTS_KEY);
        if (!raw) return [...STARTER_POSTS];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...STARTER_POSTS];
    } catch {
        return [...STARTER_POSTS];
    }
}

function writeLocalPosts(posts) {
    try {
        localStorage.setItem(LOCAL_POSTS_KEY, JSON.stringify(posts.slice(0, 25)));
    } catch {
        // Ignore
    }
}

function readLocalLikedIds() {
    try {
        const raw = localStorage.getItem(LOCAL_LIKES_KEY);
        return new Set(raw ? JSON.parse(raw) : []);
    } catch {
        return new Set();
    }
}

function writeLocalLikedIds(set) {
    try {
        localStorage.setItem(LOCAL_LIKES_KEY, JSON.stringify([...set]));
    } catch {
        // Ignore
    }
}

function readLocalCommentsMap() {
    try {
        const raw = localStorage.getItem(LOCAL_COMMENTS_KEY);
        return raw ? { ...DEFAULT_COMMENTS, ...JSON.parse(raw) } : { ...DEFAULT_COMMENTS };
    } catch {
        return { ...DEFAULT_COMMENTS };
    }
}

function writeLocalCommentsMap(map) {
    try {
        localStorage.setItem(LOCAL_COMMENTS_KEY, JSON.stringify(map));
    } catch {
        // Ignore
    }
}

export function createFeedController({
    supabase,
    isDemoMode,
    getCurrentUser,
    getActiveGroupCode,
    getActiveUserName,
    onOpenReveal
}) {
    const feedScroller = document.getElementById('feedScroller');
    const commentsOverlay = document.getElementById('feedCommentsOverlay');
    const commentsModal = document.getElementById('feedCommentsModal');
    const commentsListEl = document.getElementById('feedCommentsList');
    const commentsCountEl = document.getElementById('feedCommentsCount');
    const commentsCloseBtn = document.getElementById('feedCommentsCloseBtn');
    const commentForm = document.getElementById('feedCommentForm');
    const commentInput = document.getElementById('feedCommentInput');

    let postsCache = [];
    let likedIds = readLocalLikedIds();
    let commentsMap = readLocalCommentsMap();
    let activeCommentPost = null;
    let activeCommentCountEl = null;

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
            empty.textContent = 'Sê o primeiro a comentar este treino.';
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
        activeCommentPost = post;
        activeCommentCountEl = countEl;

        if (commentsOverlay) commentsOverlay.classList.add('is-open');
        if (commentsModal) commentsModal.classList.add('is-open');

        // Render cached/local immediately
        const localList = commentsMap[post.id] || [];
        renderCommentsList(localList);

        if (!isDemoMode() && !post.isStarter && supabase) {
            try {
                const { data, error } = await supabase
                    .from('post_comments')
                    .select('*')
                    .eq('post_id', post.id)
                    .order('created_at', { ascending: true });

                if (!error && Array.isArray(data)) {
                    commentsMap[post.id] = data;
                    renderCommentsList(data);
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
            if (!activeCommentPost || !commentInput) return;

            const body = commentInput.value.trim();
            if (!body) return;

            const post = activeCommentPost;
            const uName = getActiveUserName();
            const newComment = {
                id: `c-${Date.now()}`,
                author_name: uName,
                body,
                created_at: new Date().toISOString()
            };

            commentInput.value = '';
            const currentList = [...(commentsMap[post.id] || []), newComment];
            commentsMap[post.id] = currentList;
            writeLocalCommentsMap(commentsMap);
            renderCommentsList(currentList);
            if (activeCommentCountEl) activeCommentCountEl.textContent = String(currentList.length);

            if (!isDemoMode() && !post.isStarter && supabase) {
                try {
                    const user = getCurrentUser();
                    const { error } = await supabase.from('post_comments').insert([
                        {
                            post_id: post.id,
                            user_id: user?.id || null,
                            author_name: uName,
                            body
                        }
                    ]);
                    if (error) throw error;
                } catch (err) {
                    console.warn('Comentário guardado localmente:', err);
                }
            }
        });
    }

    function renderPosts(posts) {
        if (!feedScroller) return;
        postsCache = posts;
        feedScroller.innerHTML = '';

        posts.forEach((post, index) => {
            const isLiked = likedIds.has(post.id);
            const postComments = commentsMap[post.id] || [];

            const article = document.createElement('article');
            article.className = 'feed-post';
            article.dataset.postId = post.id;

            const bgImg = document.createElement('img');
            bgImg.className = 'feed-post-img';
            bgImg.src = post.photo_url;
            bgImg.alt = `Foto de ${post.club_name || post.group_code || 'tréximo'}`;
            bgImg.decoding = 'async';
            bgImg.loading = index === 0 ? 'eager' : 'lazy';
            if (index === 0) bgImg.fetchPriority = 'high';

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

            const stamp = document.createElement('div');
            stamp.className = 'feed-stamp';
            const stampText = document.createElement('div');
            stampText.className = 'feed-stamp-text';
            const kmNum = Number(post.distance_km);
            const kmText = Number.isFinite(kmNum) && kmNum > 0 ? `${kmNum.toFixed(1)} KM` : 'TREINO';
            stampText.textContent = `${kmText} | ${post.pace_label || '5:15/KM'}`;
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
                    tagText: `TRÉXIMO • ${post.group_code || clubTitle}`,
                    distanceText: kmText,
                    paceText: `PACE MÉDIO: ${post.pace_label || '5:15/KM'}`
                });
            });

            reactions.append(likeBtn, commentBtn, shareBtn);
            article.append(bgImg, gradient, clubInfo, stamp, reactions);
            feedScroller.appendChild(article);
        });
    }

    async function toggleLike(post, btnEl, iconEl, countEl) {
        const wasLiked = likedIds.has(post.id);
        const nextLiked = !wasLiked;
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

        if (isDemoMode() || post.isStarter) {
            writeLocalLikedIds(likedIds);
            writeLocalPosts(postsCache);
            return;
        }

        const user = getCurrentUser();
        if (!user) return;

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
            writeLocalLikedIds(likedIds);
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

    async function load() {
        commentsMap = readLocalCommentsMap();

        if (isDemoMode()) {
            likedIds = readLocalLikedIds();
            renderPosts(readLocalPosts());
            return;
        }

        try {
            const { data: posts, error } = await withTimeout(
                supabase
                    .from('posts')
                    .select('*')
                    .order('created_at', { ascending: false })
                    .limit(20),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar o Feed.'
            );

            if (error || !Array.isArray(posts) || posts.length === 0) {
                renderPosts(readLocalPosts());
                return;
            }

            const user = getCurrentUser();
            if (user) {
                const { data: likesData } = await supabase
                    .from('post_likes')
                    .select('post_id')
                    .eq('user_id', user.id);

                if (Array.isArray(likesData)) {
                    likedIds = new Set(likesData.map((l) => l.post_id));
                }
            }

            renderPosts(posts);
        } catch (err) {
            console.warn('A usar Feed local de fallback:', err);
            renderPosts(readLocalPosts());
        }
    }

    async function publishRoulettePost({ photoUrl, distanceKm = 5.0, paceLabel = '5:15/KM' }) {
        if (!photoUrl) return;
        const gCode = getActiveGroupCode();
        const uName = getActiveUserName();
        const user = getCurrentUser();

        const localPost = {
            id: `local-${Date.now()}`,
            group_code: gCode,
            club_name: `Grupo ${gCode}`,
            author_name: uName,
            photo_url: photoUrl,
            distance_km: distanceKm,
            pace_label: paceLabel,
            likes_count: 0,
            created_at: new Date().toISOString(),
            isStarter: isDemoMode()
        };

        if (isDemoMode()) {
            const next = [localPost, ...readLocalPosts()];
            writeLocalPosts(next);
            renderPosts(next);
            return;
        }

        try {
            const { data, error } = await withTimeout(
                supabase
                    .from('posts')
                    .insert([
                        {
                            group_code: gCode,
                            author_id: user?.id || null,
                            author_name: uName,
                            club_name: `Grupo ${gCode}`,
                            photo_url: photoUrl,
                            distance_km: distanceKm,
                            pace_label: paceLabel
                        }
                    ])
                    .select('*')
                    .single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao publicar foto no Feed.'
            );

            if (!error && data) {
                renderPosts([data, ...postsCache.filter((p) => p.id !== data.id)]);
                return;
            }
        } catch (err) {
            console.warn('Tabela posts indisponível, a exibir localmente:', err);
        }

        const next = [localPost, ...postsCache];
        renderPosts(next);
    }

    return {
        load,
        publishRoulettePost,
        closeComments
    };
}
