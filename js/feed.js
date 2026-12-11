// Real FY Feed Controller (Supabase posts + post_likes with Demo/Offline fallback)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_POSTS_KEY = 'treximo_demo_posts';
const LOCAL_LIKES_KEY = 'treximo_demo_likes';

const STARTER_POSTS = [
    {
        id: 'starter-1',
        group_code: 'MONSANTO',
        club_name: 'Monsanto Runners',
        author_name: 'Monsanto Runners',
        photo_url:
            'https://images.unsplash.com/photo-1552674605-15cff6f030cc?q=80&w=1080&auto=format&fit=crop',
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
            'https://images.unsplash.com/photo-1571008887538-b36bb32f4571?q=80&w=1080&auto=format&fit=crop',
        distance_km: 5.0,
        pace_label: '5:15/KM',
        likes_count: 89,
        created_at: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
        isStarter: true
    }
];

function formatRelativeTime(isoDate) {
    const ts = new Date(isoDate).getTime();
    if (Number.isNaN(ts)) return 'Agora mesmo';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Agora mesmo';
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
        // Ignore storage errors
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
        // Ignore storage errors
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
    let postsCache = [];
    let likedIds = readLocalLikedIds();

    function renderPosts(posts) {
        if (!feedScroller) return;
        postsCache = posts;
        feedScroller.innerHTML = '';

        posts.forEach((post) => {
            const isLiked = likedIds.has(post.id);
            const article = document.createElement('article');
            article.className = 'feed-post';
            article.dataset.postId = post.id;
            article.style.backgroundImage = `linear-gradient(to bottom, rgba(0, 0, 0, 0.35) 0%, transparent 35%), url("${post.photo_url}")`;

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
            clubText.textContent = `${clubTitle} • ${formatRelativeTime(post.created_at)}`;

            clubInfo.append(avatar, clubText);

            const stamp = document.createElement('div');
            stamp.className = 'feed-stamp';
            const stampText = document.createElement('div');
            stampText.className = 'feed-stamp-text';
            const kmNum = Number(post.distance_km);
            const kmText = Number.isFinite(kmNum) && kmNum > 0 ? `${kmNum.toFixed(1)} KM` : 'TREINO';
            stampText.textContent = `${kmText} | PACE: ${post.pace_label || '5:15/KM'}`;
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

            // Group / Author Info Button
            const commentBtn = document.createElement('button');
            commentBtn.type = 'button';
            commentBtn.className = 'feed-action btn-comment';
            commentBtn.setAttribute('aria-label', 'Autor da foto');
            commentBtn.innerHTML = `<span class="feed-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg></span><span class="feed-action-count"></span>`;
            commentBtn.querySelector('.feed-action-count').textContent = post.group_code || 'TRX';
            commentBtn.addEventListener('click', () => {
                showToast(`Foto de ${post.author_name || clubTitle} (${post.group_code})`, 2500, 'light');
            });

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
            article.append(gradient, clubInfo, stamp, reactions);
            feedScroller.appendChild(article);
        });
    }

    async function toggleLike(post, btnEl, iconEl, countEl) {
        const wasLiked = likedIds.has(post.id);
        const nextLiked = !wasLiked;
        const prevCount = Number(post.likes_count) || 0;
        const nextCount = nextLiked ? prevCount + 1 : Math.max(0, prevCount - 1);

        // Optimistic UI update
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
            // Rollback optimistic state
            if (wasLiked) likedIds.add(post.id);
            else likedIds.delete(post.id);
            post.likes_count = prevCount;
            btnEl.classList.toggle('is-liked', wasLiked);
            iconEl.classList.toggle('liked', wasLiked);
            countEl.textContent = String(prevCount);
            showToast('Não foi possível guardar o like.', 2500, 'error');
        }
    }

    async function load() {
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

        // Fallback visual imediato mesmo antes da migração 002
        const next = [localPost, ...postsCache];
        renderPosts(next);
    }

    return {
        load,
        publishRoulettePost
    };
}
