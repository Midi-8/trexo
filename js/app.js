import {
    createSupabaseClient,
    formatPaceFromSeconds,
    getOAuthRedirectUrl,
    parsePaceToSeconds,
    REQUEST_TIMEOUT_MS,
    withTimeout
} from './supabase.js';
import {
    registerServiceWorker,
    showToast,
    triggerRouletteAlert
} from './ui.js';
import {
    captureInviteGroupCode,
    clearPendingInviteGroup,
    generateGroupCode,
    getPendingInviteGroup,
    sanitizeGroupCode
} from './groups.js';
import { createInviteModalController } from './invite-modal.js';
import { createHomeDataController } from './home.js';
import { createFeedController } from './feed.js';
import { createGroupHubController } from './group-hub.js';
import { createCameraController } from './camera.js';
import { createRevealController } from './reveal.js';
import { createRunTrackerController } from './run.js';
import { createLiveRunController } from './live-run.js';
import { createLeaderboardController } from './leaderboard.js';
import {
    addKmToActiveShoe,
    createProfileHubController,
    exportTrainingToIcs,
    getSavedAvatarConfig,
    initTheme,
    renderAvatarInto
} from './profile.js';

initTheme();
registerServiceWorker();

function purgeLegacyDemoStorage() {
    try {
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key) continue;
            if (
                key.startsWith('treximo_demo_') ||
                key.startsWith('treximo_training_') ||
                key.startsWith('treximo_schedule_')
            ) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));

        const rawRuns = localStorage.getItem('treximo_run_history_v1');
        if (rawRuns) {
            const parsed = JSON.parse(rawRuns);
            if (Array.isArray(parsed)) {
                const cleaned = parsed.filter((r) => !String(r?.id || '').startsWith('run-demo-'));
                if (cleaned.length !== parsed.length) {
                    localStorage.setItem('treximo_run_history_v1', JSON.stringify(cleaned));
                }
            }
        }
    } catch {
        // Ignore storage errors
    }
}

purgeLegacyDemoStorage();

function initApp() {
    const supabase = createSupabaseClient();
    const invitedGroup = captureInviteGroupCode();

    // --- DOM REFERENCES ---
    const viewLoading = document.getElementById('view-loading');
    const viewOnboarding = document.getElementById('view-onboarding');
    const viewCompleteProfile = document.getElementById('view-complete-profile');
    const viewHome = document.getElementById('view-home');
    const viewCamera = document.getElementById('view-camera');
    const viewReward = document.getElementById('view-reward');
    const viewReveal = document.getElementById('view-reveal');
    const viewFeed = document.getElementById('view-feed');
    const viewGroup = document.getElementById('view-group');
    const viewAdmin = document.getElementById('view-admin');
    const viewRun = document.getElementById('view-run');
    const viewLeaderboard = document.getElementById('view-leaderboard');
    const viewProfile = document.getElementById('view-profile');

    const allViews = [
        viewLoading,
        viewOnboarding,
        viewCompleteProfile,
        viewHome,
        viewCamera,
        viewReward,
        viewReveal,
        viewFeed,
        viewGroup,
        viewAdmin,
        viewRun,
        viewLeaderboard,
        viewProfile
    ].filter(Boolean);

    const homeGroupBadge = document.getElementById('homeGroupBadge');
    const inviteGroupBtn = document.getElementById('inviteGroupBtn');
    const adminGroupBadge = document.getElementById('adminGroupBadge');
    const adminInviteBtn = document.getElementById('adminInviteBtn');
    const adminTriggerBtn = document.getElementById('adminTriggerBtn');
    const homeCameraBtn = document.getElementById('homeCameraBtn');
    const homeRunBtn = document.getElementById('homeRunBtn');
    const openLeaderboardBtn = document.getElementById('openLeaderboardBtn');
    const homeProfileBtn = document.getElementById('homeProfileBtn');
    const groupProfileBtn = document.getElementById('groupProfileBtn');
    const exportIcsBtn = document.getElementById('exportIcsBtn');
    const inviteNoticeBanner = document.getElementById('inviteNoticeBanner');
    const homeInButton = document.getElementById('homeInButton');
    const homePaceModal = document.getElementById('homePaceModal');
    const homeModalOverlay = document.getElementById('homeModalOverlay');
    const homeModalTitle = document.getElementById('homeModalTitle');
    const cancelCheckInBtn = document.getElementById('cancelCheckInBtn');
    const homePaceBtns = document.querySelectorAll('.home-pace-btn');

    // --- APP STATE ---
    let currentUser = null;
    let currentProfile = null;
    let activeView = viewLoading;
    let showViewTimer = null;
    let authResolved = false;
    let isEditingProfile = false;
    let latestGroupPhotoUrl = '';
    let currentSelectedPace = '';
    let rouletteChannel = null;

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

    // Show invite banner if user arrived via ?group=CODE
    if (invitedGroup && inviteNoticeBanner) {
        inviteNoticeBanner.textContent = `Convidado para o grupo ${invitedGroup}`;
        inviteNoticeBanner.classList.remove('hidden');
    }

    // --- CONTROLLERS ---
    const revealController = createRevealController({
        onBack: () => showView(viewHome)
    });

    const homeDataController = createHomeDataController({
        supabase,
        getCurrentUser: () => currentUser,
        getActiveGroupCode
    });

    const feedController = createFeedController({
        supabase,
        getCurrentUser: () => currentUser,
        getActiveGroupCode,
        getActiveUserName,
        onOpenReveal: (data) => {
            revealController.setData(data);
            showView(viewReveal);
        }
    });

    const cameraController = createCameraController({
        supabase,
        getCurrentUser: () => currentUser,
        getActiveGroupCode,
        getActiveUserName,
        getCustomMission: () => homeDataController.getCustomMission(),
        onClose: () => showView(viewHome),
        onUploadSuccess: async (publicUrl) => {
            const paceFormatted = formatPaceFromSeconds(currentProfile?.pace_avg) || '05:15';
            await feedController.publishRoulettePost({
                photoUrl: publicUrl,
                distanceKm: 5.0,
                paceLabel: `${paceFormatted}/KM`
            });
            invalidateTabCache('feed');
            openRewardView(publicUrl);
        }
    });

    let groupHubController = null;
    let runTrackerController = null;

    const liveRunController = createLiveRunController({
        supabase,
        getCurrentUser: () => currentUser,
        getActiveGroupCode,
        getActiveUserName,
        onPresenceChange: (runners) => {
            groupHubController?.renderLiveRunners(runners);
        },
        onCheerReceived: ({ fromName }) => {
            if (activeView === viewRun) {
                runTrackerController?.receiveCheer(fromName);
            } else {
                showToast(`${fromName} enviou-te apoio.`, 2600, 'volt');
            }
        }
    });

    runTrackerController = createRunTrackerController({
        supabase,
        getCurrentUser: () => currentUser,
        getActiveGroupCode,
        liveRunController,
        onClose: () => showView(viewHome),
        onFinishRun: async ({ distanceKm, paceLabel, routePoints }) => {
            await homeDataController.addMonthlyKm(distanceKm);
            const shoeRes = await addKmToActiveShoe({
                supabase,
                userId: currentUser?.id,
                profile: currentProfile,
                deltaKm: distanceKm
            });
            if (currentProfile && Array.isArray(shoeRes?.shoes)) {
                currentProfile = { ...currentProfile, shoes: shoeRes.shoes };
            }
            if (shoeRes?.warning) {
                setTimeout(() => showToast(shoeRes.warning, 4200, 'light'), 800);
            }
            invalidateTabCache('home', 'group');
            revealController.setData({
                photoUrl: latestGroupPhotoUrl,
                tagText: `TRÉXIMO • ${getActiveGroupCode()}`,
                distanceText: `${distanceKm.toFixed(2)} KM`,
                paceText: `PACE MÉDIO: ${paceLabel}`,
                routePoints: routePoints || []
            });
            showView(viewReveal);
        }
    });

    const profileHubController = createProfileHubController({
        supabase,
        getCurrentUser: () => currentUser,
        getCurrentProfile: () => currentProfile,
        getActiveGroupCode,
        getActiveUserName,
        onBack: () => showView(viewHome),
        onEditDetails: () => openProfileView({ editMode: true }),
        onOpenRunStory: ({ distanceKm, paceLabel, routePoints }) => {
            revealController.setData({
                photoUrl: latestGroupPhotoUrl,
                tagText: `TRÉXIMO • ${getActiveGroupCode()}`,
                distanceText: `${Number(distanceKm || 0).toFixed(2)} KM`,
                paceText: `PACE MÉDIO: ${paceLabel || '05:15/KM'}`,
                routePoints: routePoints || []
            });
            showView(viewReveal);
        },
        onAvatarChanged: (cfg, uName) => {
            if (currentProfile) {
                currentProfile = {
                    ...currentProfile,
                    avatar_config: cfg,
                    avatar_url: cfg?.photoUrl || ''
                };
            }
            const name = uName || getActiveUserName();
            renderAvatarInto(homeProfileBtn, cfg, name);
            renderAvatarInto(groupProfileBtn, cfg, name);
        }
    });

    const initialAvatarCfg = getSavedAvatarConfig(null);
    const initialUserName = localStorage.getItem('userName') || '';
    renderAvatarInto(homeProfileBtn, initialAvatarCfg, initialUserName);
    renderAvatarInto(groupProfileBtn, initialAvatarCfg, initialUserName);

    const inviteModalController = createInviteModalController();

    groupHubController = createGroupHubController({
        supabase,
        getCurrentUser: () => currentUser,
        getCurrentProfile: () => currentProfile,
        getActiveGroupCode,
        getActiveUserName,
        getCurrentTraining: () => homeDataController.getCurrentTraining(),
        onInvite: () => inviteModalController.open(getActiveGroupCode()),
        onExportIcs: () => {
            const training = homeDataController.getCurrentTraining();
            if (!training?.title) {
                showToast('Ainda não existe nenhum treino agendado.', 2500, 'error');
                return;
            }
            exportTrainingToIcs({
                title: training.title,
                schedule_time: training.schedule_time,
                location: training.location,
                groupCode: getActiveGroupCode()
            });
        },
        onPassTorch: async (memberName) => {
            const res = await homeDataController.passTorch(memberName);
            if (!res?.ok) {
                showToast(res?.error || 'Não foi possível atualizar o destaque.', 3000, 'error');
                return;
            }
            await groupHubController.sendMessage(`${memberName} foi escolhido destaque da semana.`);
            invalidateTabCache('home', 'group');
            groupHubController.load();
            showToast(`${memberName} marcado como destaque.`, 2600, 'volt');
        },
        onSendCheer: ({ toUserId, toName }) => liveRunController.sendCheer({ toUserId, toName })
    });

    const leaderboardController = createLeaderboardController({
        supabase,
        getActiveGroupCode,
        getActiveUserName,
        getCurrentProfile: () => currentProfile,
        getCurrentTraining: () => homeDataController.getCurrentTraining(),
        onBack: () => showView(viewHome)
    });

    // --- VIEW ROUTING ---
    function showView(viewElement) {
        if (!viewElement) return;
        clearTimeout(showViewTimer);

        if (activeView === viewCamera && viewElement !== viewCamera) {
            cameraController.reset();
        }
        if (activeView === viewRun && viewElement !== viewRun) {
            runTrackerController.reset();
        }
        if (activeView === viewHome && viewElement !== viewHome) {
            closeHomeModal();
        }
        if (activeView === viewFeed && viewElement !== viewFeed) {
            feedController.closeComments();
        }
        if (activeView === viewGroup && viewElement !== viewGroup) {
            groupHubController.closePollModal();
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
        showView(viewReward);
    }

    function openRevealWithPhoto(photoUrl) {
        const gCode = getActiveGroupCode();
        const paceFormatted = formatPaceFromSeconds(currentProfile?.pace_avg) || '05:15';
        const training = homeDataController.getCurrentTraining();
        revealController.setData({
            photoUrl: photoUrl || latestGroupPhotoUrl,
            tagText: `TRÉXIMO • ${gCode}`,
            distanceText: training?.title || 'TREINO FEITO',
            paceText: `PACE MÉDIO: ${paceFormatted}/KM`
        });
        showView(viewReveal);
    }

    function updateGroupUI(profile) {
        const groupCode = profile?.current_group_code;
        const avatarCfg = getSavedAvatarConfig(profile);
        const uName = profile?.full_name || getActiveUserName();
        renderAvatarInto(homeProfileBtn, avatarCfg, uName);
        renderAvatarInto(groupProfileBtn, avatarCfg, uName);

        if (homeGroupBadge) {
            if (groupCode) {
                homeGroupBadge.textContent = `GRUPO ${groupCode}`;
                homeGroupBadge.classList.remove('hidden');
            } else {
                homeGroupBadge.classList.add('hidden');
            }
        }

        if (inviteGroupBtn) {
            inviteGroupBtn.classList.toggle('hidden', !groupCode);
        }

        if (adminGroupBadge) {
            if (groupCode) {
                adminGroupBadge.textContent = `GRUPO ${groupCode}`;
                adminGroupBadge.classList.remove('hidden');
            } else {
                adminGroupBadge.classList.add('hidden');
            }
        }

        if (adminTriggerBtn) {
            const hasExplicitRole = typeof profile?.role === 'string' && profile.role.length > 0;
            const canAccessAdmin = !hasExplicitRole || profile.role === 'captain';
            adminTriggerBtn.classList.toggle('hidden', !canAccessAdmin);
        }
    }

    function prefillProfileForm(profile) {
        const heightInput = document.getElementById('profileHeight');
        const weightInput = document.getElementById('profileWeight');
        const paceInput = document.getElementById('profilePace');
        const levelSelect = document.getElementById('profileLevel');
        const groupInput = document.getElementById('profileGroup');

        if (profile) {
            if (heightInput && profile.height_cm) heightInput.value = profile.height_cm;
            if (weightInput && profile.weight_kg) weightInput.value = profile.weight_kg;
            if (paceInput && profile.pace_avg) paceInput.value = formatPaceFromSeconds(profile.pace_avg);
            if (levelSelect && profile.athlete_level) levelSelect.value = profile.athlete_level;
            if (groupInput && profile.current_group_code) groupInput.value = profile.current_group_code;
        }

        // Pre-fill group code automatically if user came via invite link ?group=CODE
        const pendingInvite = getPendingInviteGroup();
        if (groupInput && pendingInvite && !groupInput.value) {
            groupInput.value = pendingInvite;
        }
    }

    function openProfileView({ editMode = false } = {}) {
        isEditingProfile = editMode;
        const titleEl = document.getElementById('profileTitle');
        const subtitleEl = document.getElementById('profileSubtitle');
        const cancelBtn = document.getElementById('profileCancelBtn');
        const saveBtn = document.getElementById('saveProfileBtn');

        if (titleEl) titleEl.textContent = editMode ? 'EDITAR PERFIL' : 'O TEU PERFIL';
        if (subtitleEl) {
            subtitleEl.textContent = editMode
                ? 'Atualiza os teus dados ou muda de grupo.'
                : 'Preenche os teus dados para entrar no grupo.';
        }
        if (saveBtn) saveBtn.textContent = editMode ? 'Guardar Alterações' : 'Guardar e Entrar';
        if (cancelBtn) cancelBtn.classList.toggle('hidden', !editMode);

        prefillProfileForm(currentProfile);
        showView(viewCompleteProfile);
    }

    // --- AUTH & PROFILE ROUTING ---
    async function checkUserProfile(userId) {
        if (!supabase || !userId) return null;
        try {
            let res = await withTimeout(
                supabase
                    .from('profiles')
                    .select('id, full_name, avatar_url, username, height_cm, weight_kg, pace_avg, athlete_level, current_group_code, role, avatar_config, personal_records, shoes')
                    .eq('id', userId)
                    .single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar o perfil.'
            );

            if (res.error && String(res.error.message || '').includes('shoes')) {
                res = await withTimeout(
                    supabase
                        .from('profiles')
                        .select('id, full_name, avatar_url, username, height_cm, weight_kg, pace_avg, athlete_level, current_group_code, role, avatar_config, personal_records')
                        .eq('id', userId)
                        .single(),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao carregar o perfil.'
                );
            }

            const { data, error } = res;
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

    function resetCheckInButton() {
        currentSelectedPace = '';
        if (!homeInButton) return;
        homeInButton.textContent = 'VOU';
        homeInButton.classList.remove('checked-in');
        homeInButton.disabled = false;
    }

    function setCheckedInState(pace = '') {
        if (pace) currentSelectedPace = pace;
        if (!homeInButton) return;
        homeInButton.textContent = 'PRONTO';
        homeInButton.classList.add('checked-in');
    }

    async function syncCheckInStatus() {
        resetCheckInButton();
        const gCode = getActiveGroupCode();
        const uName = getActiveUserName();
        if (!gCode || gCode === 'NO_GROUP' || !supabase || !currentUser) return;

        try {
            let { data, error } = await supabase
                .from('checkins')
                .select('name, pace')
                .eq('group_code', gCode)
                .eq('user_id', currentUser.id)
                .limit(1);

            if (!error && (!Array.isArray(data) || data.length === 0)) {
                const legacy = await supabase
                    .from('checkins')
                    .select('name, pace')
                    .eq('group_code', gCode)
                    .eq('name', uName)
                    .limit(1);
                data = legacy.data;
                error = legacy.error;
            }

            if (!error && Array.isArray(data) && data.length > 0) {
                setCheckedInState(data[0].pace || '');
            }
        } catch (err) {
            console.error('Erro ao sincronizar check-in:', err);
        }
    }

    async function handleLogout() {
        if (!supabase) return;
        try {
            await supabase.auth.signOut();
            showToast('Sessão terminada.', 2500, 'light');
        } catch (err) {
            console.error('Erro ao terminar sessão:', err);
            showToast('Não foi possível terminar a sessão.', 3000, 'error');
        }
    }

    // Surface any OAuth error returned by Google/Supabase in URL query or hash
    (() => {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const oauthError =
            searchParams.get('error_description') ||
            hashParams.get('error_description') ||
            searchParams.get('error') ||
            hashParams.get('error');
        if (oauthError) {
            console.error('Erro OAuth retornado no callback:', oauthError);
            showToast(`Erro no login Google: ${oauthError}`, 5000, 'error');
            window.history.replaceState({}, document.title, window.location.pathname);
        }
    })();

    if (!supabase) {
        showView(viewOnboarding);
        showToast('Não foi possível ligar ao servidor de autenticação.', 3500, 'error');
    } else {
        setTimeout(() => {
            if (!authResolved && activeView === viewLoading) {
                showView(viewOnboarding);
            }
        }, 3000);

        async function handleAuthSession(event, session) {
            try {
                if (event === 'TOKEN_REFRESHED' && session) {
                    currentUser = session.user;
                    return;
                }

                if (!session) {
                    currentUser = null;
                    currentProfile = null;
                    latestGroupPhotoUrl = '';
                    groupHubController.unsubscribe();
                    liveRunController.disconnect();
                    if (rouletteChannel) {
                        supabase.removeChannel(rouletteChannel);
                        rouletteChannel = null;
                    }
                    invalidateTabCache();
                    supabase.removeAllChannels();
                    localStorage.removeItem('userName');
                    localStorage.removeItem('groupCode');
                    resetCheckInButton();
                    updateGroupUI(null);
                    const gBtn = document.getElementById('loginGoogleBtn');
                    if (gBtn) gBtn.disabled = false;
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
                clearPendingInviteGroup();
                localStorage.setItem('userName', profile.full_name || getActiveUserName());
                localStorage.setItem('groupCode', profile.current_group_code);

                updateGroupUI(profile);
                connectRouletteListener(profile.current_group_code, profile.full_name);
                liveRunController.connect(profile.current_group_code);
                syncCheckInStatus();
                homeDataController.load();
                showView(viewHome);
            } catch (err) {
                console.error('Erro crítico no router de autenticação:', err);
                if (currentUser) openProfileView({ editMode: false });
                else showView(viewOnboarding);
            }
        }

        supabase.auth.onAuthStateChange((event, session) => {
            authResolved = true;
            setTimeout(() => {
                handleAuthSession(event, session);
            }, 0);
        });
    }

    // --- SUPABASE REALTIME (ROLETA) ---
    function connectRouletteListener(userGroup, userName) {
        if (!supabase) return;
        const uName = userName || getActiveUserName();
        const groupCode = userGroup || 'NO_GROUP';

        if (rouletteChannel) {
            supabase.removeChannel(rouletteChannel);
            rouletteChannel = null;
        }

        rouletteChannel = supabase
            .channel(`public:roulette_spins:${groupCode}`)
            .on(
                'postgres_changes',
                {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'roulette_spins',
                    filter: `group_code=eq.${groupCode}`
                },
                (payload) => handleRoletaEvent(payload, uName, groupCode)
            )
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'roulette_spins',
                    filter: `group_code=eq.${groupCode}`
                },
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
            feedController.load();
            openRewardView(newRow.photo_url);
            return;
        }

        if (newRow.chosen_name === activeUserName) {
            triggerRouletteAlert();
            openCameraFlow();
            showToast('Calhou-te a foto do grupo.', 3600, 'light');
        } else {
            showToast(`${newRow.chosen_name} foi escolhido para a foto.`, 3600, 'volt');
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
            if (!supabase) {
                showToast('Sem ligação ao servidor.', 3000, 'error');
                return;
            }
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
                showToast(err.message || 'Credenciais inválidas ou servidor pausado.', 3500, 'error');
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
            if (!supabase) return;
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
            if (!supabase) return;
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
    const generateGroupBtn = document.getElementById('generateGroupBtn');
    const profileGroupInput = document.getElementById('profileGroup');

    if (generateGroupBtn && profileGroupInput) {
        generateGroupBtn.addEventListener('click', () => {
            const newCode = generateGroupCode();
            profileGroupInput.value = newCode;
            showToast(`Código gerado: ${newCode}`, 2500, 'volt');
        });
    }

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

    if (inviteGroupBtn) {
        inviteGroupBtn.addEventListener('click', () => inviteModalController.open(getActiveGroupCode()));
    }

    if (adminInviteBtn) {
        adminInviteBtn.addEventListener('click', () => inviteModalController.open(getActiveGroupCode()));
    }

    if (profileForm) {
        profileForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!currentUser) return;

            const heightNum = Number(document.getElementById('profileHeight')?.value);
            const weightNum = Number(document.getElementById('profileWeight')?.value);
            const paceSeconds = parsePaceToSeconds(document.getElementById('profilePace')?.value);
            const level = document.getElementById('profileLevel')?.value;
            const group = sanitizeGroupCode(document.getElementById('profileGroup')?.value);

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
                    avatar_url: currentProfile?.avatar_url || currentUser.user_metadata?.avatar_url || '',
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
                clearPendingInviteGroup();
                localStorage.setItem('userName', uName);
                localStorage.setItem('groupCode', group);

                updateGroupUI(currentProfile);
                connectRouletteListener(group, uName);
                liveRunController.connect(group);
                syncCheckInStatus();
                invalidateTabCache();
                homeDataController.load();
                lastTabLoadAt.home = Date.now();
                showView(viewHome);
                showToast('Perfil guardado.', 2500, 'volt');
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

    // --- CAMERA, RUN TRACKER & LEADERBOARD SHORTCUTS ---
    if (homeCameraBtn) {
        homeCameraBtn.addEventListener('click', () => {
            openCameraFlow();
        });
    }

    if (homeRunBtn && viewRun) {
        homeRunBtn.addEventListener('click', () => {
            runTrackerController.open();
            showView(viewRun);
        });
    }

    if (openLeaderboardBtn && viewLeaderboard) {
        openLeaderboardBtn.addEventListener('click', () => {
            leaderboardController.load();
            showView(viewLeaderboard);
        });
    }

    if (homeProfileBtn && viewProfile) {
        homeProfileBtn.addEventListener('click', () => {
            profileHubController.load();
            showView(viewProfile);
        });
    }

    if (groupProfileBtn && viewProfile) {
        groupProfileBtn.addEventListener('click', () => {
            profileHubController.load();
            showView(viewProfile);
        });
    }

    if (exportIcsBtn) {
        exportIcsBtn.addEventListener('click', () => {
            const training = homeDataController.getCurrentTraining();
            if (!training?.title) {
                showToast('Ainda não existe nenhum treino agendado.', 2500, 'error');
                return;
            }
            exportTrainingToIcs({
                title: training.title,
                schedule_time: training.schedule_time,
                location: training.location,
                groupCode: getActiveGroupCode()
            });
        });
    }

    // --- HOME EVENT LOGIC ---
    function openHomeModal() {
        if (!homeModalOverlay || !homePaceModal) return;
        const isCheckedIn = Boolean(homeInButton?.classList.contains('checked-in'));

        if (homeModalTitle) {
            homeModalTitle.textContent = isCheckedIn ? 'ALTERAR O TEU RITMO' : 'ESCOLHE O TEU RITMO';
        }
        if (cancelCheckInBtn) {
            cancelCheckInBtn.classList.toggle('hidden', !isCheckedIn);
        }
        homePaceBtns.forEach((btn) => {
            const btnPace = btn.dataset.pace || btn.textContent.trim();
            btn.classList.toggle('is-selected', isCheckedIn && btnPace === currentSelectedPace);
        });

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
            openHomeModal();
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

    if (cancelCheckInBtn) {
        cancelCheckInBtn.addEventListener('click', async () => {
            const prevPace = currentSelectedPace;
            closeHomeModal();
            resetCheckInButton();

            try {
                const gCode = getActiveGroupCode();
                if (!currentUser) throw new Error('Sessão inválida.');

                const { error } = await supabase
                    .from('checkins')
                    .delete()
                    .eq('group_code', gCode)
                    .eq('user_id', currentUser.id);

                if (error) throw error;
                invalidateTabCache('home', 'group');
                homeDataController.load();
                showToast('Presença cancelada.', 2500, 'light');
            } catch (err) {
                console.error('Erro ao cancelar check-in:', err);
                setCheckedInState(prevPace);
                showToast('Erro ao cancelar presença.', 3000, 'error');
            }
        });
    }

    homePaceBtns.forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (!homeInButton) return;

            const wasCheckedIn = homeInButton.classList.contains('checked-in');
            const prevPace = currentSelectedPace;
            const selectedPace = btn.dataset.pace || btn.textContent.trim();

            closeHomeModal();
            setCheckedInState(selectedPace);

            try {
                const uName = getActiveUserName();
                const gCode = getActiveGroupCode();
                if (!currentUser) throw new Error('Sessão inválida.');

                if (wasCheckedIn) {
                    const { error } = await supabase
                        .from('checkins')
                        .update({ pace: selectedPace, name: uName })
                        .eq('group_code', gCode)
                        .eq('user_id', currentUser.id);
                    if (error) throw error;
                } else {
                    const { error } = await supabase
                        .from('checkins')
                        .insert([
                            {
                                user_id: currentUser.id,
                                pace: selectedPace,
                                name: uName,
                                group_code: gCode
                            }
                        ]);
                    if (error) throw error;
                }

                invalidateTabCache('home', 'group');
                homeDataController.load();
                showToast(
                    wasCheckedIn ? `Ritmo alterado: ${selectedPace}` : `Check-in confirmado: ${selectedPace}`,
                    2500,
                    'volt'
                );
            } catch (err) {
                console.error('Erro ao registar check-in:', err);
                if (wasCheckedIn) setCheckedInState(prevPace);
                else resetCheckInButton();
                showToast('Erro ao guardar ritmo. Tenta novamente.', 3000, 'error');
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

    // --- 3-PAGE CORE NAVIGATION (FY ← INÍCIO → GRUPO) + SMART CACHE + SWIPE ---
    const TAB_CACHE_TTL_MS = 15000;
    const lastTabLoadAt = { feed: 0, home: 0, group: 0 };

    function invalidateTabCache(...tabs) {
        const targets = tabs.length > 0 ? tabs : ['feed', 'home', 'group'];
        targets.forEach((t) => {
            lastTabLoadAt[t] = 0;
        });
    }

    function openMainTab(tab, { force = false } = {}) {
        const now = Date.now();
        const isStale = force || now - (lastTabLoadAt[tab] || 0) > TAB_CACHE_TTL_MS;

        if (tab === 'feed' && viewFeed) {
            showView(viewFeed);
            if (isStale) {
                lastTabLoadAt.feed = now;
                feedController.load();
            }
        } else if (tab === 'group' && viewGroup) {
            showView(viewGroup);
            if (isStale) {
                lastTabLoadAt.group = now;
                groupHubController.load();
            }
        } else if (viewHome) {
            showView(viewHome);
            if (isStale) {
                lastTabLoadAt.home = now;
                homeDataController.load();
            }
        }
    }

    document.querySelectorAll('[data-main-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
            openMainTab(btn.dataset.mainTab);
        });
    });

    // Mobile horizontal swipe between the 3 core pages: FY <-> INÍCIO <-> GRUPO
    let touchStartX = 0;
    let touchStartY = 0;
    let touchBlocked = false;

    document.addEventListener(
        'touchstart',
        (e) => {
            if (e.touches.length !== 1) return;
            const target = e.target;
            touchBlocked = Boolean(
                target.closest('input, textarea, select, .home-schedule-strip, .group-quick-chips, .home-bottom-sheet.is-open, .feed-comments-sheet.is-open, .group-poll-sheet.is-open, .invite-modal-card.is-open')
            );
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
        },
        { passive: true }
    );

    document.addEventListener(
        'touchend',
        (e) => {
            if (touchBlocked || e.changedTouches.length !== 1) return;
            if (activeView !== viewFeed && activeView !== viewHome && activeView !== viewGroup) return;

            const dx = e.changedTouches[0].clientX - touchStartX;
            const dy = e.changedTouches[0].clientY - touchStartY;

            if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.5) return;

            if (dx < 0) {
                // Swipe left -> go right (FY -> INÍCIO -> GRUPO)
                if (activeView === viewFeed) openMainTab('home');
                else if (activeView === viewHome) openMainTab('group');
            } else {
                // Swipe right -> go left (GRUPO -> INÍCIO -> FY)
                if (activeView === viewGroup) openMainTab('home');
                else if (activeView === viewHome) openMainTab('feed');
            }
        },
        { passive: true }
    );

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

    function renderAdminStats(rows) {
        const list = rows || [];
        const total = list.length;
        const buckets = { coelho: [], medio: [], social: [], caminhada: [] };

        list.forEach((row) => {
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
    }

    async function loadAdminStats() {
        const gCode = getActiveGroupCode();

        try {
            const { data, error } = await supabase
                .from('checkins')
                .select('pace, name')
                .eq('group_code', gCode);

            if (error) throw error;
            renderAdminStats(data || []);
        } catch (err) {
            console.error('Erro ao carregar estatísticas do admin:', err);
            showToast('Erro ao carregar dados do grupo.', 3000, 'error');
        }
    }

    if (adminTriggerBtn && viewAdmin) {
        adminTriggerBtn.addEventListener('click', () => {
            showView(viewAdmin);
            loadAdminStats();
            homeDataController.load();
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

                showToast(`Roleta lançada · ${chosenName}`, 3200, 'volt');
                showView(viewHome);
            } catch (err) {
                console.error('Erro na Roleta:', err);
                showToast('Erro ao rodar a roleta. Verifica a ligação.', 3500, 'error');
            } finally {
                adminStartBtn.disabled = false;
            }
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
