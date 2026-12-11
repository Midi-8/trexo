import {
    createSupabaseClient,
    formatPaceFromSeconds,
    getOAuthRedirectUrl,
    parsePaceToSeconds,
    REQUEST_TIMEOUT_MS,
    withTimeout
} from './supabase.js';
import {
    isDevMode,
    registerServiceWorker,
    showToast,
    triggerRouletteAlert
} from './ui.js';
import { createCameraController } from './camera.js';
import { createRevealController } from './reveal.js';

registerServiceWorker();

document.addEventListener('DOMContentLoaded', () => {
    const supabase = createSupabaseClient();
    if (!supabase) return;

    // --- DOM REFERENCES ---
    const viewLoading = document.getElementById('view-loading');
    const viewOnboarding = document.getElementById('view-onboarding');
    const viewCompleteProfile = document.getElementById('view-complete-profile');
    const viewHome = document.getElementById('view-home');
    const viewCamera = document.getElementById('view-camera');
    const viewReward = document.getElementById('view-reward');
    const viewReveal = document.getElementById('view-reveal');
    const viewFeed = document.getElementById('view-feed');
    const viewAdmin = document.getElementById('view-admin');

    const allViews = [
        viewLoading,
        viewOnboarding,
        viewCompleteProfile,
        viewHome,
        viewCamera,
        viewReward,
        viewReveal,
        viewFeed,
        viewAdmin
    ].filter(Boolean);

    const devTriggerBtn = document.getElementById('devTriggerAlarm');
    const homeGroupBadge = document.getElementById('homeGroupBadge');
    const adminGroupBadge = document.getElementById('adminGroupBadge');
    const adminTriggerBtn = document.getElementById('adminTriggerBtn');

    // --- APP STATE ---
    let currentUser = null;
    let currentProfile = null;
    let activeView = viewLoading;
    let showViewTimer = null;
    let authResolved = false;
    let isEditingProfile = false;
    let latestGroupPhotoUrl = '';

    function getActiveUserName() {
        return (
            currentProfile?.full_name ||
            currentUser?.user_metadata?.full_name ||
            currentUser?.email?.split('@')[0] ||
            'Atleta'
        );
    }

    function getActiveGroupCode() {
        return currentProfile?.current_group_code || 'NO_GROUP';
    }

    // --- CONTROLLERS ---
    const revealController = createRevealController({
        onBack: () => showView(viewHome)
    });

    const cameraController = createCameraController({
        supabase,
        getActiveGroupCode,
        getActiveUserName,
        onClose: () => showView(viewHome),
        onUploadSuccess: (publicUrl) => openRewardView(publicUrl)
    });

    // --- VIEW ROUTING ---
    function showView(viewElement) {
        if (!viewElement) return;
        clearTimeout(showViewTimer);

        if (activeView === viewCamera && viewElement !== viewCamera) {
            cameraController.reset();
        }
        if (activeView === viewHome && viewElement !== viewHome) {
            closeHomeModal();
        }

        allViews.forEach((v) => v.classList.add('hidden'));
        activeView = viewElement;

        showViewTimer = setTimeout(() => {
            viewElement.classList.remove('hidden');
        }, 40);
    }

    function openCameraFlow() {
        showView(viewCamera);
        cameraController.open();
    }

    function openRewardView(photoUrl) {
        latestGroupPhotoUrl = photoUrl || '';
        const rewardImg = document.getElementById('rewardImage');
        if (rewardImg && photoUrl) {
            rewardImg.src = photoUrl;
        }
        cameraController.hideLoading();
        injectGroupPostInFeed(photoUrl);
        showView(viewReward);
    }

    function openRevealWithPhoto(photoUrl) {
        const gCode = getActiveGroupCode();
        const paceFormatted = formatPaceFromSeconds(currentProfile?.pace_avg) || '05:15';
        revealController.setData({
            photoUrl: photoUrl || latestGroupPhotoUrl,
            tagText: `TRÉXIMO • ${gCode}`,
            distanceText: 'TREINO FEITO',
            paceText: `PACE MÉDIO: ${paceFormatted}/KM`
        });
        showView(viewReveal);
    }

    function updateGroupUI(profile) {
        const groupCode = profile?.current_group_code;

        if (homeGroupBadge) {
            if (groupCode) {
                homeGroupBadge.textContent = `GRUPO ${groupCode} ✎`;
                homeGroupBadge.classList.remove('hidden');
            } else {
                homeGroupBadge.classList.add('hidden');
            }
        }

        if (adminGroupBadge) {
            if (groupCode) {
                adminGroupBadge.textContent = `GRUPO ${groupCode}`;
                adminGroupBadge.classList.remove('hidden');
            } else {
                adminGroupBadge.classList.add('hidden');
            }
        }

        // Respeita role='captain' caso a migração SQL já tenha sido aplicada; caso contrário mantém visível
        if (adminTriggerBtn) {
            const hasExplicitRole = typeof profile?.role === 'string' && profile.role.length > 0;
            const canAccessAdmin = !hasExplicitRole || profile.role === 'captain';
            adminTriggerBtn.classList.toggle('hidden', !canAccessAdmin);
        }
    }

    function prefillProfileForm(profile) {
        if (!profile) return;
        const heightInput = document.getElementById('profileHeight');
        const weightInput = document.getElementById('profileWeight');
        const paceInput = document.getElementById('profilePace');
        const levelSelect = document.getElementById('profileLevel');
        const groupInput = document.getElementById('profileGroup');

        if (heightInput && profile.height_cm) heightInput.value = profile.height_cm;
        if (weightInput && profile.weight_kg) weightInput.value = profile.weight_kg;
        if (paceInput && profile.pace_avg) paceInput.value = formatPaceFromSeconds(profile.pace_avg);
        if (levelSelect && profile.athlete_level) levelSelect.value = profile.athlete_level;
        if (groupInput && profile.current_group_code) groupInput.value = profile.current_group_code;
    }

    function openProfileView({ editMode = false } = {}) {
        isEditingProfile = editMode;
        const titleEl = document.getElementById('profileTitle');
        const subtitleEl = document.getElementById('profileSubtitle');
        const cancelBtn = document.getElementById('profileCancelBtn');
        const saveBtn = document.getElementById('saveProfileBtn');

        if (titleEl) titleEl.textContent = editMode ? 'EDITAR PERFIL' : 'QUASE LÁ';
        if (subtitleEl) {
            subtitleEl.textContent = editMode
                ? 'ATUALIZA OS TEUS DADOS OU TROCA DE GRUPO.'
                : 'PREENCHE O TEU PERFIL PARA ENTRAR NO GRUPO.';
        }
        if (saveBtn) saveBtn.textContent = editMode ? 'Guardar Alterações' : 'Guardar e Entrar';
        if (cancelBtn) cancelBtn.classList.toggle('hidden', !editMode);

        prefillProfileForm(currentProfile);
        showView(viewCompleteProfile);
    }

    // --- AUTH & PROFILE ROUTING ---
    async function checkUserProfile(userId) {
        if (!userId) return null;
        try {
            const { data, error } = await withTimeout(
                supabase.from('profiles').select('*').eq('id', userId).single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar o perfil.'
            );

            if (error && error.code !== 'PGRST116') {
                console.error('Erro ao obter perfil:', error);
                return null;
            }
            return data || null;
        } catch (err) {
            console.error('Falha ao verificar perfil:', err);
            return null;
        }
    }

    const homeInButton = document.getElementById('homeInButton');

    function resetCheckInButton() {
        if (!homeInButton) return;
        homeInButton.textContent = 'IN';
        homeInButton.classList.remove('checked-in');
        homeInButton.disabled = false;
    }

    function setCheckedInState() {
        if (!homeInButton) return;
        homeInButton.textContent = 'DENTRO';
        homeInButton.classList.add('checked-in');
    }

    async function syncCheckInStatus() {
        resetCheckInButton();
        const gCode = getActiveGroupCode();
        const uName = getActiveUserName();
        if (!gCode || gCode === 'NO_GROUP') return;

        try {
            const { data, error } = await supabase
                .from('checkins')
                .select('name')
                .eq('group_code', gCode)
                .eq('name', uName)
                .limit(1);

            if (!error && Array.isArray(data) && data.length > 0) {
                setCheckedInState();
            }
        } catch (err) {
            console.error('Erro ao sincronizar check-in:', err);
        }
    }

    async function syncLatestGroupPhoto() {
        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP') return;

        try {
            const { data, error } = await supabase
                .from('roulette_spins')
                .select('photo_url, chosen_name')
                .eq('group_code', gCode)
                .limit(1);

            if (!error && Array.isArray(data) && data[0]?.photo_url) {
                latestGroupPhotoUrl = data[0].photo_url;
                injectGroupPostInFeed(data[0].photo_url, data[0].chosen_name);
            }
        } catch (err) {
            console.error('Erro ao carregar foto do grupo:', err);
        }
    }

    async function handleLogout() {
        try {
            await supabase.auth.signOut();
            showToast('Sessão terminada.', 2500, 'light');
        } catch (err) {
            console.error('Erro ao terminar sessão:', err);
            showToast('Não foi possível terminar a sessão.', 3000, 'error');
        }
    }

    setTimeout(() => {
        if (!authResolved && activeView === viewLoading) {
            showView(viewOnboarding);
        }
    }, REQUEST_TIMEOUT_MS);

    supabase.auth.onAuthStateChange(async (event, session) => {
        authResolved = true;

        try {
            if (event === 'TOKEN_REFRESHED' && session) {
                currentUser = session.user;
                return;
            }

            if (!session) {
                currentUser = null;
                currentProfile = null;
                latestGroupPhotoUrl = '';
                supabase.removeAllChannels();
                localStorage.removeItem('userName');
                localStorage.removeItem('groupCode');
                resetCheckInButton();
                updateGroupUI(null);
                showView(viewOnboarding);
                return;
            }

            currentUser = session.user;
            const profile = await checkUserProfile(currentUser.id);

            if (!profile || !profile.height_cm || !profile.current_group_code) {
                currentProfile = profile;
                openProfileView({ editMode: false });
                return;
            }

            currentProfile = profile;
            localStorage.setItem('userName', profile.full_name || getActiveUserName());
            localStorage.setItem('groupCode', profile.current_group_code);

            updateGroupUI(profile);
            connectRouletteListener(profile.current_group_code, profile.full_name);
            syncCheckInStatus();
            syncLatestGroupPhoto();
            showView(viewHome);
        } catch (err) {
            console.error('Erro crítico no router de autenticação:', err);
            if (currentUser) openProfileView({ editMode: false });
            else showView(viewOnboarding);
        }
    });

    // --- SUPABASE REALTIME (ROLETA) ---
    function connectRouletteListener(userGroup, userName) {
        const uName = userName || getActiveUserName();
        const groupCode = userGroup || 'NO_GROUP';

        supabase.removeAllChannels();

        supabase
            .channel(`public:roulette_spins:${groupCode}`)
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'roulette_spins' },
                (payload) => handleRoletaEvent(payload, uName, groupCode)
            )
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'roulette_spins' },
                (payload) => handleRoletaEvent(payload, uName, groupCode)
            )
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    console.log('Realtime ligado para a Roleta no grupo:', groupCode);
                }
            });
    }

    function handleRoletaEvent(payload, activeUserName, activeGroupCode) {
        const newRow = payload?.new;
        if (!newRow || newRow.group_code !== activeGroupCode) return;

        if (newRow.photo_url) {
            openRewardView(newRow.photo_url);
            return;
        }

        if (newRow.chosen_name === activeUserName) {
            triggerRouletteAlert();
            openCameraFlow();
            showToast('FOSTE ESCOLHIDO! Tira a foto!', 4000, 'light');
        } else {
            showToast(`O Capitão escolheu ${newRow.chosen_name}! Prepara-te para a foto.`, 4500, 'volt');
        }
    }

    // --- ONBOARDING & PROFILE EVENTS ---
    const authForm = document.getElementById('authForm');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const loginEmailBtn = document.getElementById('loginEmailBtn');
    const registerEmailBtn = document.getElementById('registerEmailBtn');
    const loginGoogleBtn = document.getElementById('loginGoogleBtn');

    if (authForm) {
        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = authEmail?.value.trim();
            const password = authPassword?.value;

            if (!email || !password) {
                showToast('Preenche o email e a password.', 3000, 'error');
                return;
            }

            if (loginEmailBtn) {
                loginEmailBtn.textContent = 'A ENTRAR...';
                loginEmailBtn.disabled = true;
            }

            try {
                const { error } = await supabase.auth.signInWithPassword({ email, password });
                if (error) throw error;
            } catch (err) {
                console.error('Erro no login por email:', err);
                showToast(err.message || 'Credenciais inválidas.', 3500, 'error');
            } finally {
                if (loginEmailBtn) {
                    loginEmailBtn.textContent = 'ENTRAR';
                    loginEmailBtn.disabled = false;
                }
            }
        });
    }

    if (registerEmailBtn) {
        registerEmailBtn.addEventListener('click', async () => {
            const email = authEmail?.value.trim();
            const password = authPassword?.value;

            if (!email || !password) {
                showToast('Preenche o email e a password para registar.', 3000, 'error');
                return;
            }
            if (password.length < 6) {
                showToast('A password deve ter pelo menos 6 caracteres.', 3000, 'error');
                return;
            }

            registerEmailBtn.disabled = true;
            try {
                const { error } = await supabase.auth.signUp({ email, password });
                if (error) throw error;
                showToast('Registo criado! Verifica o teu email.', 4000, 'volt');
            } catch (err) {
                console.error('Erro no registo:', err);
                showToast(err.message || 'Erro ao criar conta.', 3500, 'error');
            } finally {
                registerEmailBtn.disabled = false;
            }
        });
    }

    if (loginGoogleBtn) {
        loginGoogleBtn.addEventListener('click', async () => {
            loginGoogleBtn.disabled = true;
            try {
                const { error } = await supabase.auth.signInWithOAuth({
                    provider: 'google',
                    options: { redirectTo: getOAuthRedirectUrl() }
                });
                if (error) throw error;
            } catch (err) {
                console.error('Erro no login com Google:', err);
                showToast(err.message || 'Erro ao iniciar sessão com o Google.', 3500, 'error');
                loginGoogleBtn.disabled = false;
            }
        });
    }

    const profileForm = document.getElementById('profileForm');
    const saveProfileBtn = document.getElementById('saveProfileBtn');
    const profileCancelBtn = document.getElementById('profileCancelBtn');
    const profileLogoutBtn = document.getElementById('profileLogoutBtn');

    if (profileLogoutBtn) {
        profileLogoutBtn.addEventListener('click', handleLogout);
    }

    if (profileCancelBtn) {
        profileCancelBtn.addEventListener('click', () => {
            isEditingProfile = false;
            showView(viewHome);
        });
    }

    if (homeGroupBadge) {
        homeGroupBadge.addEventListener('click', () => {
            openProfileView({ editMode: true });
        });
    }

    if (profileForm) {
        profileForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!currentUser) return;

            const heightNum = Number(document.getElementById('profileHeight')?.value);
            const weightNum = Number(document.getElementById('profileWeight')?.value);
            const paceSeconds = parsePaceToSeconds(document.getElementById('profilePace')?.value);
            const level = document.getElementById('profileLevel')?.value;
            const group = String(document.getElementById('profileGroup')?.value || '')
                .trim()
                .toUpperCase();

            if (!heightNum || heightNum < 100 || heightNum > 250) {
                showToast('Indica uma altura válida (100 a 250 cm).', 3000, 'error');
                return;
            }
            if (!weightNum || weightNum < 30 || weightNum > 250) {
                showToast('Indica um peso válido (30 a 250 kg).', 3000, 'error');
                return;
            }
            if (!paceSeconds) {
                showToast('Indica um pace válido (ex: 05:30).', 3000, 'error');
                return;
            }
            if (!level || !group) {
                showToast('Preenche todos os campos corretamente.', 3000, 'error');
                return;
            }

            if (saveProfileBtn) {
                saveProfileBtn.textContent = 'A Guardar...';
                saveProfileBtn.disabled = true;
            }

            try {
                const uName =
                    currentUser.user_metadata?.full_name ||
                    currentUser.email?.split('@')[0] ||
                    'Atleta';

                const baseFields = {
                    full_name: uName,
                    avatar_url: currentUser.user_metadata?.avatar_url || '',
                    username: currentUser.email?.split('@')[0] || `user_${Date.now()}`,
                    height_cm: heightNum,
                    weight_kg: weightNum,
                    pace_avg: paceSeconds,
                    athlete_level: level || 'Iniciante',
                    current_group_code: group
                };

                const profileData = { id: currentUser.id, ...baseFields };

                let { error } = isEditingProfile
                    ? await withTimeout(
                          supabase.from('profiles').update(baseFields).eq('id', currentUser.id),
                          REQUEST_TIMEOUT_MS,
                          'Timeout ao atualizar perfil no Supabase.'
                      )
                    : await withTimeout(
                          supabase.from('profiles').insert(profileData),
                          REQUEST_TIMEOUT_MS,
                          'Timeout ao criar perfil no Supabase.'
                      );

                if (
                    !isEditingProfile &&
                    error &&
                    (error.code === '23505' ||
                        error.message?.toLowerCase().includes('duplicate') ||
                        error.message?.toLowerCase().includes('already exists'))
                ) {
                    const updateResult = await withTimeout(
                        supabase.from('profiles').update(baseFields).eq('id', currentUser.id),
                        REQUEST_TIMEOUT_MS,
                        'Timeout ao atualizar perfil no Supabase.'
                    );
                    error = updateResult.error;
                }

                if (error) throw error;

                currentProfile = { ...(currentProfile || {}), ...profileData };
                isEditingProfile = false;
                localStorage.setItem('userName', uName);
                localStorage.setItem('groupCode', group);

                updateGroupUI(currentProfile);
                connectRouletteListener(group, uName);
                syncCheckInStatus();
                syncLatestGroupPhoto();
                showView(viewHome);
                showToast('Perfil guardado!', 2500, 'volt');
            } catch (err) {
                console.error('Erro ao guardar perfil:', err);
                showToast(
                    err.message || 'Erro ao guardar o perfil. Verifica a consola para mais detalhes.',
                    4000,
                    'error'
                );
            } finally {
                if (saveProfileBtn) {
                    saveProfileBtn.textContent = isEditingProfile
                        ? 'Guardar Alterações'
                        : 'Guardar e Entrar';
                    saveProfileBtn.disabled = false;
                }
            }
        });
    }

    // --- DEV TRIGGER ROUTING ---
    if (devTriggerBtn && isDevMode()) {
        devTriggerBtn.classList.remove('hidden');
        devTriggerBtn.addEventListener('click', () => {
            triggerRouletteAlert();
            openCameraFlow();
        });
    }

    // --- HOME EVENT LOGIC ---
    const homePaceModal = document.getElementById('homePaceModal');
    const homeModalOverlay = document.getElementById('homeModalOverlay');
    const homePaceBtns = document.querySelectorAll('.home-pace-btn');

    function openHomeModal() {
        if (!homeModalOverlay || !homePaceModal) return;
        homeModalOverlay.classList.add('is-open');
        homePaceModal.classList.add('is-open');
        homeModalOverlay.setAttribute('aria-hidden', 'false');
        homePaceModal.setAttribute('aria-hidden', 'false');
    }

    function closeHomeModal() {
        if (!homeModalOverlay || !homePaceModal) return;
        homePaceModal.classList.remove('is-open');
        homeModalOverlay.classList.remove('is-open');
        homeModalOverlay.setAttribute('aria-hidden', 'true');
        homePaceModal.setAttribute('aria-hidden', 'true');
    }

    if (homeInButton) {
        homeInButton.addEventListener('click', () => {
            if (!homeInButton.classList.contains('checked-in')) {
                openHomeModal();
            }
        });
    }

    if (homeModalOverlay) {
        homeModalOverlay.addEventListener('click', closeHomeModal);
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && homePaceModal && homePaceModal.classList.contains('is-open')) {
            closeHomeModal();
        }
    });

    homePaceBtns.forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (!homeInButton || homeInButton.classList.contains('checked-in')) return;

            const selectedPace = btn.textContent.trim();
            closeHomeModal();
            setCheckedInState();

            try {
                const { error } = await supabase
                    .from('checkins')
                    .insert([
                        {
                            pace: selectedPace,
                            name: getActiveUserName(),
                            group_code: getActiveGroupCode()
                        }
                    ]);

                if (error) throw error;
                showToast(`Check-in confirmado: ${selectedPace}`, 2500, 'volt');
            } catch (err) {
                console.error('Erro ao registar check-in:', err);
                resetCheckInButton();
                showToast('Erro ao registar check-in. Tenta novamente.', 3000, 'error');
            }
        });
    });

    // --- REWARD EVENTS ---
    const rewardRevealBtn = document.getElementById('rewardRevealBtn');
    const rewardBackBtn = document.getElementById('rewardBackBtn');

    if (rewardRevealBtn) {
        rewardRevealBtn.addEventListener('click', () => {
            openRevealWithPhoto(latestGroupPhotoUrl);
        });
    }

    if (rewardBackBtn) {
        rewardBackBtn.addEventListener('click', () => {
            showView(viewHome);
        });
    }

    // --- FEED NAVIGATION & DYNAMIC GROUP POST ---
    const homeNavFy = document.getElementById('navHomeFy');
    const feedNavGrupo = document.getElementById('navFeedGrupo');
    const feedScroller = document.getElementById('feedScroller');

    if (homeNavFy && viewFeed) {
        homeNavFy.addEventListener('click', () => showView(viewFeed));
    }

    if (feedNavGrupo && viewHome) {
        feedNavGrupo.addEventListener('click', () => showView(viewHome));
    }

    function wireFeedActions(root) {
        root.querySelectorAll('.btn-like').forEach((btn) => {
            btn.addEventListener('click', () => {
                const icon = btn.querySelector('.feed-icon');
                const countEl = btn.querySelector('.feed-action-count');
                const isNowLiked = btn.classList.toggle('is-liked');

                if (icon) icon.classList.toggle('liked', isNowLiked);
                if (countEl) {
                    const current = parseInt(countEl.textContent, 10) || 0;
                    countEl.textContent = String(isNowLiked ? current + 1 : Math.max(0, current - 1));
                }
            });
        });

        root.querySelectorAll('.btn-comment').forEach((btn) => {
            btn.addEventListener('click', () => {
                showToast('Comentários disponíveis em breve.', 2200, 'light');
            });
        });

        root.querySelectorAll('.btn-share').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const photoUrl = btn.dataset.photoUrl;
                if (photoUrl) {
                    openRevealWithPhoto(photoUrl);
                    return;
                }

                const shareData = {
                    title: 'tréximo',
                    text: 'Treino registado no tréximo!',
                    url: window.location.href
                };

                if (navigator.share) {
                    try {
                        await navigator.share(shareData);
                        return;
                    } catch (err) {
                        if (err.name === 'AbortError') return;
                    }
                }
                showToast('Link copiado para partilha!', 2500, 'volt');
            });
        });
    }

    function injectGroupPostInFeed(photoUrl, photographerName) {
        if (!feedScroller || !photoUrl) return;

        const existing = document.getElementById('liveGroupFeedPost');
        if (existing) existing.remove();

        const gCode = getActiveGroupCode();
        const paceFormatted = formatPaceFromSeconds(currentProfile?.pace_avg) || '05:15';
        const authorLabel = photographerName ? ` • Foto por ${photographerName}` : '';

        const article = document.createElement('article');
        article.id = 'liveGroupFeedPost';
        article.className = 'feed-post';
        article.style.backgroundImage = `linear-gradient(to bottom, rgba(0, 0, 0, 0.35) 0%, transparent 35%), url("${photoUrl}")`;

        article.innerHTML = `
            <div class="feed-gradient"></div>
            <div class="feed-club-info">
                <div class="feed-club-avatar"></div>
                <div class="feed-club-text"></div>
            </div>
            <div class="feed-stamp">
                <div class="feed-stamp-text"></div>
            </div>
            <div class="feed-reactions">
                <button type="button" class="feed-action btn-like" aria-label="Gostar">
                    <span class="feed-icon">🔥</span>
                    <span class="feed-action-count">1</span>
                </button>
                <button type="button" class="feed-action btn-comment" aria-label="Comentários">
                    <span class="feed-icon">💬</span>
                    <span class="feed-action-count">0</span>
                </button>
                <button type="button" class="feed-action btn-share" aria-label="Criar Story">
                    <span class="feed-icon feed-icon-share">🚀</span>
                </button>
            </div>
        `;

        // Use textContent for user-derived values to avoid XSS
        article.querySelector('.feed-club-text').textContent = `Grupo ${gCode}${authorLabel}`;
        article.querySelector('.feed-stamp-text').textContent = `TRÉXIMO AO VIVO | PACE: ${paceFormatted}/KM`;
        article.querySelector('.btn-share').dataset.photoUrl = photoUrl;

        wireFeedActions(article);
        feedScroller.prepend(article);
    }

    if (feedScroller) {
        wireFeedActions(feedScroller);
    }

    // --- ADMIN EVENT LOGIC (PAINEL DO CAPITÃO) ---
    const adminBackBtn = document.getElementById('adminBackBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const adminStartBtn = document.getElementById('adminStartBtn');

    const adminOverviewNumber = viewAdmin?.querySelector('.admin-card-number');
    const paceItems = viewAdmin?.querySelectorAll('.admin-pace-item') || [];
    const paceCounts = viewAdmin?.querySelectorAll('.admin-pace-count') || [];
    const fillCoelho = viewAdmin?.querySelector('.fill-coelho');
    const fillMedio = viewAdmin?.querySelector('.fill-medio');
    const fillSocial = viewAdmin?.querySelector('.fill-social');
    const fillCaminhada = viewAdmin?.querySelector('.fill-caminhada');

    async function loadAdminStats() {
        try {
            const gCode = getActiveGroupCode();
            const { data, error } = await supabase
                .from('checkins')
                .select('pace, name')
                .eq('group_code', gCode);

            if (error) throw error;

            const rows = data || [];
            const total = rows.length;
            const buckets = {
                coelho: [],
                medio: [],
                social: [],
                caminhada: []
            };

            rows.forEach((row) => {
                const pName = row.name || 'Sem Nome';
                const pace = String(row.pace || '');
                if (pace.includes('Coelho')) buckets.coelho.push(pName);
                else if (pace.includes('Médio')) buckets.medio.push(pName);
                else if (pace.includes('Social')) buckets.social.push(pName);
                else if (pace.includes('Caminhada')) buckets.caminhada.push(pName);
            });

            const counts = [
                buckets.coelho.length,
                buckets.medio.length,
                buckets.social.length,
                buckets.caminhada.length
            ];

            if (adminOverviewNumber) adminOverviewNumber.textContent = String(total);

            if (paceCounts.length >= 4) {
                counts.forEach((c, idx) => {
                    paceCounts[idx].textContent = String(c);
                });
            }

            const pct = (n) => (total > 0 ? `${(n / total) * 100}%` : '0%');
            if (fillCoelho) fillCoelho.style.width = pct(counts[0]);
            if (fillMedio) fillMedio.style.width = pct(counts[1]);
            if (fillSocial) fillSocial.style.width = pct(counts[2]);
            if (fillCaminhada) fillCaminhada.style.width = pct(counts[3]);

            const maxCount = Math.max(...counts);
            paceItems.forEach((item, idx) => {
                item.classList.toggle('active-pace', maxCount > 0 && counts[idx] === maxCount);
            });

            const namesCoelhoEl = document.getElementById('names-coelho');
            const namesMedioEl = document.getElementById('names-medio');
            const namesSocialEl = document.getElementById('names-social');
            const namesCaminhadaEl = document.getElementById('names-caminhada');

            if (namesCoelhoEl) namesCoelhoEl.textContent = buckets.coelho.join(', ');
            if (namesMedioEl) namesMedioEl.textContent = buckets.medio.join(', ');
            if (namesSocialEl) namesSocialEl.textContent = buckets.social.join(', ');
            if (namesCaminhadaEl) namesCaminhadaEl.textContent = buckets.caminhada.join(', ');
        } catch (err) {
            console.error('Erro ao carregar estatísticas do admin:', err);
            showToast('Erro ao carregar dados do grupo.', 3000, 'error');
        }
    }

    if (adminTriggerBtn && viewAdmin) {
        adminTriggerBtn.addEventListener('click', () => {
            showView(viewAdmin);
            loadAdminStats();
        });
    }

    if (adminBackBtn) {
        adminBackBtn.addEventListener('click', () => showView(viewHome));
    }

    if (logoutBtn) {
        logoutBtn.addEventListener('click', handleLogout);
    }

    if (adminStartBtn) {
        adminStartBtn.addEventListener('click', async () => {
            adminStartBtn.disabled = true;
            try {
                const gCode = getActiveGroupCode();
                const { data, error: fetchError } = await supabase
                    .from('checkins')
                    .select('name')
                    .eq('group_code', gCode);

                if (fetchError) throw fetchError;

                if (!data || data.length === 0) {
                    showToast('Nenhum atleta registado neste grupo.', 3000, 'error');
                    return;
                }

                const randomIndex = Math.floor(Math.random() * data.length);
                const chosenName = data[randomIndex].name || 'Atleta';

                const { error: insertError } = await supabase
                    .from('roulette_spins')
                    .upsert(
                        { group_code: gCode, chosen_name: chosenName, photo_url: null },
                        { onConflict: 'group_code' }
                    );

                if (insertError) throw insertError;

                showToast(`SISTEMA ARMADO! Escolhido: ${chosenName}`, 4000, 'volt');
                showView(viewHome);
            } catch (err) {
                console.error('Erro na Roleta:', err);
                showToast('Erro ao rodar a roleta. Verifica a ligação.', 3500, 'error');
            } finally {
                adminStartBtn.disabled = false;
            }
        });
    }
});
