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
    getRoleLabel,
    isGroupAdminRole,
    isGroupOwnerRole,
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
import { initNativeAppLifecycle } from './services/nativeService.js';

initTheme();
registerServiceWorker();

function migrateAndPurgeLegacyStorage() {
    try {
        // Migra chaves antigas da marca anterior para trexo_* sem perder histórico/preferências
        const migrations = [
            ['treximo_avatar_config', 'trexo_avatar_config'],
            ['treximo_personal_records', 'trexo_personal_records'],
            ['treximo_shoes_v1', 'trexo_shoes_v1'],
            ['treximo_theme_v2', 'trexo_theme_v2'],
            ['treximo_completed_runs_count', 'trexo_completed_runs_count'],
            ['treximo_run_history_v1', 'trexo_run_history_v1'],
            ['treximo_photos_taken_count', 'trexo_photos_taken_count'],
            ['treximo_post_meta_v1', 'trexo_post_meta_v1']
        ];
        migrations.forEach(([oldKey, newKey]) => {
            const oldVal = localStorage.getItem(oldKey);
            if (oldVal !== null && localStorage.getItem(newKey) === null) {
                localStorage.setItem(newKey, oldVal);
            }
        });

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

        const rawRuns = localStorage.getItem('trexo_run_history_v1');
        if (rawRuns) {
            const parsed = JSON.parse(rawRuns);
            if (Array.isArray(parsed)) {
                const cleaned = parsed.filter((r) => !String(r?.id || '').startsWith('run-demo-'));
                if (cleaned.length !== parsed.length) {
                    localStorage.setItem('trexo_run_history_v1', JSON.stringify(cleaned));
                }
            }
        }
    } catch {
        // Ignore storage errors
    }
}

migrateAndPurgeLegacyStorage();

function initApp() {
    const supabase = createSupabaseClient();
    const invitedGroup = captureInviteGroupCode();

    // --- DOM REFERENCES ---
    const viewLoading = document.getElementById('view-loading');
    const viewOnboarding = document.getElementById('view-onboarding');
    const viewCompleteProfile = document.getElementById('view-complete-profile');
    const viewGroupSetup = document.getElementById('view-group-setup');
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
        viewGroupSetup,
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
    let currentGroupInfo = null;
    let activeView = viewLoading;
    let showViewTimer = null;
    let authResolved = false;
    let isEditingProfile = false;
    let latestGroupPhotoUrl = '';
    let latestCaptureMeta = null;
    let rewardReturnToRun = false;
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

    function getEffectiveRole() {
        return currentGroupInfo?.my_role || currentProfile?.role || 'member';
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
        getActiveGroupCode,
        isCurrentUserAdmin: () => isGroupAdminRole(getEffectiveRole())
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
        onClose: ({ fromActiveRun } = {}) => {
            showView(fromActiveRun && runTrackerController?.isActive() ? viewRun : viewHome);
        },
        onPublishPost: async (postPayload) => {
            const fallbackPace = formatPaceFromSeconds(currentProfile?.pace_avg) || '05:15';
            const cleanPace =
                postPayload.paceLabel && !postPayload.paceLabel.startsWith('--')
                    ? postPayload.paceLabel
                    : `${fallbackPace} /km`;
            await feedController.publishRoulettePost({
                ...postPayload,
                paceLabel: cleanPace
            });
            invalidateTabCache('feed');
        },
        onUploadSuccess: ({ publicUrl, fromActiveRun, challenge, telemetry, isLate, lateBySec }) => {
            latestCaptureMeta = { challenge, telemetry, isLate, lateBySec };
            rewardReturnToRun = Boolean(fromActiveRun && runTrackerController?.isActive());
            const rewardBack = document.getElementById('rewardBackBtn');
            if (rewardBack) {
                rewardBack.textContent = rewardReturnToRun ? 'Voltar à Corrida' : 'Voltar ao Grupo';
            }
            openRewardView(publicUrl);
        },
        onQueuedOffline: (_queuedItem, { fromActiveRun } = {}) => {
            invalidateTabCache('feed');
            showView(fromActiveRun && runTrackerController?.isActive() ? viewRun : viewHome);
        },
        onQueueUpdated: () => {
            invalidateTabCache('feed');
            if (activeView === viewFeed) {
                feedController.load();
            }
        }
    });

    const offlineSyncPill = document.getElementById('offlineSyncPill');
    if (offlineSyncPill) {
        offlineSyncPill.addEventListener('click', () => {
            cameraController.syncOfflineQueue({ silent: false });
        });
    }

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
        getCustomMission: () => homeDataController.getCustomMission(),
        liveRunController,
        onClose: () => showView(viewHome),
        onBeRealAlert: ({ challenge, telemetry }) => {
            openCameraFlow({
                challenge,
                telemetry,
                fromActiveRun: true,
                isRoulette: false
            });
        },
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
                tagText: `TREXO • ${getActiveGroupCode()}`,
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
        getGroupInfo: () => currentGroupInfo,
        getEffectiveRole,
        getActiveGroupCode,
        getActiveUserName,
        onBack: () => showView(viewHome),
        onEditDetails: () => openProfileView({ editMode: true }),
        onSwitchGroup: () => openGroupSetupView({ mode: 'join', allowCancel: true }),
        onLogout: handleLogout,
        onOpenRunStory: ({ distanceKm, paceLabel, routePoints }) => {
            revealController.setData({
                photoUrl: latestGroupPhotoUrl,
                tagText: `TREXO • ${getActiveGroupCode()}`,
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
        getGroupInfo: () => currentGroupInfo,
        getEffectiveRole,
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
        onSwitchGroup: () => openGroupSetupView({ mode: 'join', allowCancel: true }),
        onOpenAdmin: () => openAdminView('training'),
        onLeaveGroup: handleLeaveGroup,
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
        getEffectiveRole,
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
        // Keep active run alive when transitioning between Run <-> Camera <-> Reward (BeReal flow)
        if (
            activeView === viewRun &&
            viewElement !== viewRun &&
            viewElement !== viewCamera &&
            viewElement !== viewReward
        ) {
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

    function openCameraFlow(options = {}) {
        showView(viewCamera);
        cameraController.open(options);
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
        const tel = latestCaptureMeta?.telemetry;
        const challengeLabel = latestCaptureMeta?.challenge?.shortLabel;
        const distText =
            tel && Number(tel.distanceKm) > 0
                ? `${Number(tel.distanceKm).toFixed(2)} KM`
                : training?.title || 'TREINO FEITO';
        const paceText =
            tel?.paceLabel && !tel.paceLabel.startsWith('--')
                ? `PACE: ${tel.paceLabel.toUpperCase()}`
                : `PACE MÉDIO: ${paceFormatted}/KM`;

        revealController.setData({
            photoUrl: photoUrl || latestGroupPhotoUrl,
            tagText: challengeLabel
                ? `${challengeLabel.toUpperCase()} · ${gCode}`
                : `TREXO · ${gCode}`,
            distanceText: distText,
            paceText
        });
        showView(viewReveal);
    }

    function updateGroupUI(profile) {
        const groupCode = profile?.current_group_code;
        const groupName = currentGroupInfo?.name;
        const role = getEffectiveRole();
        const avatarCfg = getSavedAvatarConfig(profile);
        const uName = profile?.full_name || getActiveUserName();
        renderAvatarInto(homeProfileBtn, avatarCfg, uName);
        renderAvatarInto(groupProfileBtn, avatarCfg, uName);

        if (homeGroupBadge) {
            if (groupCode) {
                homeGroupBadge.textContent = groupName || `GRUPO ${groupCode}`;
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

        const adminRoleBadge = document.getElementById('adminRoleBadge');
        if (adminRoleBadge) {
            adminRoleBadge.textContent = getRoleLabel(role);
        }

        const adminGroupNameInput = document.getElementById('adminGroupNameInput');
        if (adminGroupNameInput && document.activeElement !== adminGroupNameInput) {
            adminGroupNameInput.value = groupName || (groupCode ? `Grupo ${groupCode}` : '');
        }

        if (adminTriggerBtn) {
            adminTriggerBtn.classList.toggle('hidden', !groupCode || !isGroupAdminRole(role));
        }
    }

    function prefillProfileForm(profile) {
        const nameInput = document.getElementById('profileName');
        const paceInput = document.getElementById('profilePace');
        const levelSelect = document.getElementById('profileLevel');

        const fallbackName =
            profile?.full_name ||
            currentUser?.user_metadata?.full_name ||
            currentUser?.email?.split('@')[0] ||
            '';

        if (nameInput) nameInput.value = fallbackName;
        if (profile) {
            if (paceInput && profile.pace_avg) paceInput.value = formatPaceFromSeconds(profile.pace_avg);
            if (levelSelect && profile.athlete_level) levelSelect.value = profile.athlete_level;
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
                ? 'Atualiza os teus dados de atleta.'
                : 'Preenche os teus dados base para começar.';
        }
        if (saveBtn) {
            saveBtn.textContent = editMode
                ? 'Guardar alterações'
                : currentProfile?.current_group_code
                  ? 'Guardar e continuar'
                  : 'Continuar';
        }
        if (cancelBtn) cancelBtn.classList.toggle('hidden', !editMode);

        prefillProfileForm(currentProfile);
        showView(viewCompleteProfile);
    }

    function setGroupSetupMode(mode) {
        const isJoin = mode !== 'create';
        const modeJoinBtn = document.getElementById('groupModeJoinBtn');
        const modeCreateBtn = document.getElementById('groupModeCreateBtn');
        const joinForm = document.getElementById('joinGroupForm');
        const createForm = document.getElementById('createGroupForm');

        if (modeJoinBtn) {
            modeJoinBtn.classList.toggle('is-active', isJoin);
            modeJoinBtn.setAttribute('aria-selected', String(isJoin));
        }
        if (modeCreateBtn) {
            modeCreateBtn.classList.toggle('is-active', !isJoin);
            modeCreateBtn.setAttribute('aria-selected', String(!isJoin));
        }
        if (joinForm) joinForm.classList.toggle('hidden', !isJoin);
        if (createForm) createForm.classList.toggle('hidden', isJoin);
    }

    function openGroupSetupView({ mode = 'join', allowCancel = false } = {}) {
        const pendingInvite = getPendingInviteGroup();
        const inviteBanner = document.getElementById('groupSetupInviteBanner');
        const joinInput = document.getElementById('joinGroupCodeInput');
        const cancelBtns = document.querySelectorAll('.group-setup-cancel-btn');
        const logoutBtns = document.querySelectorAll('.group-setup-logout-btn');
        const titleEl = document.getElementById('groupSetupTitle');

        if (titleEl) {
            titleEl.textContent = allowCancel ? 'MUDAR OU CRIAR GRUPO' : 'ENTRA OU CRIA UM GRUPO';
        }
        if (inviteBanner) {
            if (pendingInvite) {
                inviteBanner.textContent = `Convidado para o grupo ${pendingInvite}`;
                inviteBanner.classList.remove('hidden');
            } else {
                inviteBanner.classList.add('hidden');
            }
        }
        if (joinInput) {
            joinInput.value = pendingInvite || '';
        }

        cancelBtns.forEach((btn) => btn.classList.toggle('hidden', !allowCancel));
        logoutBtns.forEach((btn) => btn.classList.toggle('hidden', allowCancel));

        setGroupSetupMode(pendingInvite ? 'join' : mode);
        showView(viewGroupSetup);
    }

    async function loadGroupInfo(profile) {
        if (!supabase || !profile?.current_group_code) {
            currentGroupInfo = null;
            return null;
        }
        try {
            const { data, error } = await supabase.rpc('get_my_group_info');
            if (!error && data) {
                currentGroupInfo = data;
                if (data.my_role && currentProfile) {
                    currentProfile = { ...currentProfile, role: data.my_role };
                }
                return data;
            }
        } catch {
            // Fallback for databases before migration 009
        }
        currentGroupInfo = {
            code: profile.current_group_code,
            name: '',
            my_role: profile.role || 'member',
            members_count: 1
        };
        return currentGroupInfo;
    }

    async function activateGroupSession(profile, groupInfo = null) {
        currentProfile = profile;
        const gCode = currentProfile.current_group_code;

        if (groupInfo) {
            currentGroupInfo = groupInfo;
        } else if (!currentGroupInfo || currentGroupInfo.code !== gCode) {
            currentGroupInfo = {
                code: gCode,
                name: localStorage.getItem(`trexo_group_name_${gCode}`) || '',
                my_role: profile.role || 'member',
                members_count: 1
            };
        }

        clearPendingInviteGroup();
        localStorage.setItem('userName', currentProfile.full_name || getActiveUserName());
        localStorage.setItem('groupCode', gCode);

        // Paint Home immediately without waiting for secondary RPCs
        updateGroupUI(currentProfile);
        invalidateTabCache();
        lastTabLoadAt.home = Date.now();
        showView(viewHome);

        // Fetch Home data, check-in status and fresh group metadata in parallel
        homeDataController.load();
        syncCheckInStatus();
        if (!groupInfo) {
            loadGroupInfo(profile).then((info) => {
                if (info?.name) {
                    localStorage.setItem(`trexo_group_name_${gCode}`, info.name);
                }
                if (currentProfile?.current_group_code === gCode) {
                    updateGroupUI(currentProfile);
                }
            });
        } else if (groupInfo.name) {
            localStorage.setItem(`trexo_group_name_${gCode}`, groupInfo.name);
        }

        // Defer Realtime WebSockets & offline queue flush slightly so initial Home paint stays 60 FPS
        setTimeout(() => {
            if (currentProfile?.current_group_code !== gCode) return;
            connectRouletteListener(gCode, currentProfile.full_name);
            liveRunController.connect(gCode);
            cameraController.syncOfflineQueue({ silent: true });
        }, 150);
    }

    function isMissingRpcError(err) {
        const msg = String(err?.message || '');
        return err?.code === 'PGRST202' || /schema cache|could not find the function/i.test(msg);
    }

    async function handleLeaveGroup() {
        const gCode = getActiveGroupCode();
        if (!supabase || !gCode || gCode === 'NO_GROUP') return;
        const ok = window.confirm('Tens a certeza que queres sair deste grupo?');
        if (!ok) return;

        try {
            const { error } = await withTimeout(
                supabase.rpc('leave_group'),
                REQUEST_TIMEOUT_MS,
                'Timeout ao sair do grupo.'
            );
            if (error) {
                if (!isMissingRpcError(error) || !currentUser?.id) throw error;
                await supabase
                    .from('checkins')
                    .delete()
                    .eq('group_code', gCode)
                    .eq('user_id', currentUser.id);
                const { error: profErr } = await supabase
                    .from('profiles')
                    .update({ current_group_code: '' })
                    .eq('id', currentUser.id);
                if (profErr) throw profErr;
            }

            groupHubController.unsubscribe();
            liveRunController.disconnect();
            if (rouletteChannel) {
                supabase.removeChannel(rouletteChannel);
                rouletteChannel = null;
            }
            localStorage.removeItem('groupCode');
            resetCheckInButton();
            invalidateTabCache();

            currentGroupInfo = null;
            if (currentProfile) {
                currentProfile = { ...currentProfile, current_group_code: '', role: 'member' };
            }
            updateGroupUI(currentProfile);
            showToast('Saíste do grupo.', 2400, 'light');
            openGroupSetupView({ mode: 'join', allowCancel: false });
        } catch (err) {
            console.error('Erro ao sair do grupo:', err);
            showToast(err?.message || 'Não foi possível sair do grupo.', 3000, 'error');
        }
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

    async function ensureUserProfileExists(user) {
        if (!supabase || !user?.id) return null;
        const existing = await checkUserProfile(user.id);
        if (existing) return existing;

        const uName =
            user.user_metadata?.full_name ||
            user.email?.split('@')[0] ||
            'Atleta';
        const starterProfile = {
            id: user.id,
            full_name: uName,
            avatar_url: user.user_metadata?.avatar_url || '',
            username: user.email?.split('@')[0] || `user_${Date.now()}`,
            height_cm: 175,
            weight_kg: 70,
            pace_avg: 330,
            athlete_level: 'Intermédio',
            current_group_code: '',
            role: 'member'
        };

        try {
            const { error } = await withTimeout(
                supabase.from('profiles').insert(starterProfile),
                REQUEST_TIMEOUT_MS,
                'Timeout ao inicializar perfil.'
            );
            if (!error || error.code === '23505') {
                return (await checkUserProfile(user.id)) || starterProfile;
            }
        } catch (err) {
            console.warn('Não foi possível criar perfil inicial automático:', err);
        }
        return starterProfile;
    }

    function resetCheckInButton() {
        currentSelectedPace = '';
        if (!homeInButton) return;
        homeInButton.textContent = 'TREXO?';
        homeInButton.classList.remove('checked-in');
        homeInButton.disabled = false;
    }

    function setCheckedInState(pace = '') {
        if (pace) currentSelectedPace = pace;
        if (!homeInButton) return;
        homeInButton.textContent = 'TREXO!';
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

        let activeBootUserId = null;
        let inFlightBootUserId = null;

        async function handleAuthSession(event, session) {
            try {
                if (event === 'TOKEN_REFRESHED' && session) {
                    currentUser = session.user;
                    return;
                }

                if (!session) {
                    activeBootUserId = null;
                    inFlightBootUserId = null;
                    currentUser = null;
                    currentProfile = null;
                    currentGroupInfo = null;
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

                const uid = session.user.id;
                // Dedupe duplicate INITIAL_SESSION + SIGNED_IN events for the same already-active user
                if (
                    (activeBootUserId === uid && currentProfile?.id === uid) ||
                    inFlightBootUserId === uid
                ) {
                    currentUser = session.user;
                    return;
                }
                inFlightBootUserId = uid;

                currentUser = session.user;
                const profile = await ensureUserProfileExists(currentUser);
                inFlightBootUserId = null;
                activeBootUserId = uid;

                if (!profile || !profile.current_group_code) {
                    currentProfile = profile;
                    localStorage.setItem('userName', profile?.full_name || getActiveUserName());
                    updateGroupUI(profile);
                    openGroupSetupView({ mode: 'join', allowCancel: false });
                    return;
                }

                await activateGroupSession(profile);
            } catch (err) {
                inFlightBootUserId = null;
                console.error('Erro crítico no router de autenticação:', err);
                if (currentUser) openGroupSetupView({ mode: 'join', allowCancel: false });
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
            openCameraFlow({
                isRoulette: true,
                fromActiveRun: runTrackerController?.isActive(),
                telemetry: runTrackerController?.isActive()
                    ? runTrackerController.getLiveTelemetry()
                    : null
            });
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
            openMainTab('group');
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

            const nameVal = String(document.getElementById('profileName')?.value || '').trim();
            const paceSeconds = parsePaceToSeconds(document.getElementById('profilePace')?.value);
            const level = document.getElementById('profileLevel')?.value;

            if (nameVal.length < 2) {
                showToast('Indica o teu nome (mínimo 2 caracteres).', 3000, 'error');
                return;
            }
            if (!paceSeconds) {
                showToast('Indica um pace válido (ex: 05:30).', 3000, 'error');
                return;
            }
            if (!level) {
                showToast('Escolhe o teu nível de corrida.', 3000, 'error');
                return;
            }

            if (saveProfileBtn) {
                saveProfileBtn.textContent = 'A guardar...';
                saveProfileBtn.disabled = true;
            }

            try {
                const baseFields = {
                    full_name: nameVal,
                    avatar_url: currentProfile?.avatar_url || currentUser.user_metadata?.avatar_url || '',
                    username: currentUser.email?.split('@')[0] || `user_${Date.now()}`,
                    pace_avg: paceSeconds,
                    athlete_level: level || 'Iniciante'
                };

                const hasExistingProfile = Boolean(currentProfile?.id);
                let { error } = hasExistingProfile
                    ? await withTimeout(
                          supabase.from('profiles').update(baseFields).eq('id', currentUser.id),
                          REQUEST_TIMEOUT_MS,
                          'Timeout ao atualizar perfil.'
                      )
                    : await withTimeout(
                          supabase
                              .from('profiles')
                              .insert({ id: currentUser.id, ...baseFields, current_group_code: '' }),
                          REQUEST_TIMEOUT_MS,
                          'Timeout ao criar perfil.'
                      );

                if (!hasExistingProfile && error && error.code === '23502') {
                    // Compatibilidade se a migração 010 (height_cm/weight_kg opcionais) ainda não tiver corrido
                    const fallbackInsert = await withTimeout(
                        supabase.from('profiles').insert({
                            id: currentUser.id,
                            ...baseFields,
                            height_cm: currentProfile?.height_cm || 175,
                            weight_kg: currentProfile?.weight_kg || 70,
                            current_group_code: ''
                        }),
                        REQUEST_TIMEOUT_MS,
                        'Timeout ao criar perfil.'
                    );
                    error = fallbackInsert.error;
                }

                if (
                    !hasExistingProfile &&
                    error &&
                    (error.code === '23505' ||
                        error.message?.toLowerCase().includes('duplicate') ||
                        error.message?.toLowerCase().includes('already exists'))
                ) {
                    const updateResult = await withTimeout(
                        supabase.from('profiles').update(baseFields).eq('id', currentUser.id),
                        REQUEST_TIMEOUT_MS,
                        'Timeout ao atualizar perfil.'
                    );
                    error = updateResult.error;
                }

                if (error) throw error;
                currentProfile = { ...(currentProfile || {}), id: currentUser.id, ...baseFields };
                localStorage.setItem('userName', nameVal);

                const wasEditing = isEditingProfile;
                isEditingProfile = false;

                if (!currentProfile.current_group_code) {
                    openGroupSetupView({ mode: 'join', allowCancel: false });
                    return;
                }

                updateGroupUI(currentProfile);
                if (wasEditing) {
                    showView(viewHome);
                    showToast('Perfil guardado.', 2400, 'volt');
                } else {
                    await activateGroupSession(currentProfile);
                }
            } catch (err) {
                console.error('Erro ao guardar perfil:', err);
                showToast(err?.message || 'Não foi possível guardar o perfil.', 3500, 'error');
            } finally {
                if (saveProfileBtn) {
                    saveProfileBtn.textContent = isEditingProfile
                        ? 'Guardar alterações'
                        : 'Continuar';
                    saveProfileBtn.disabled = false;
                }
            }
        });
    }

    // --- GROUP SETUP (JOIN OR CREATE GROUP) ---
    const groupModeJoinBtn = document.getElementById('groupModeJoinBtn');
    const groupModeCreateBtn = document.getElementById('groupModeCreateBtn');
    const joinGroupForm = document.getElementById('joinGroupForm');
    const joinGroupCodeInput = document.getElementById('joinGroupCodeInput');
    const joinGroupSubmitBtn = document.getElementById('joinGroupSubmitBtn');
    const createGroupForm = document.getElementById('createGroupForm');
    const createGroupNameInput = document.getElementById('createGroupNameInput');
    const createGroupCodeInput = document.getElementById('createGroupCodeInput');
    const createGroupSubmitBtn = document.getElementById('createGroupSubmitBtn');

    if (groupModeJoinBtn) {
        groupModeJoinBtn.addEventListener('click', () => setGroupSetupMode('join'));
    }
    if (groupModeCreateBtn) {
        groupModeCreateBtn.addEventListener('click', () => setGroupSetupMode('create'));
    }

    document.querySelectorAll('.group-setup-cancel-btn').forEach((btn) => {
        btn.addEventListener('click', () => showView(viewHome));
    });
    document.querySelectorAll('.group-setup-logout-btn').forEach((btn) => {
        btn.addEventListener('click', handleLogout);
    });

    if (joinGroupForm) {
        joinGroupForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!supabase || !currentUser) return;
            const code = sanitizeGroupCode(joinGroupCodeInput?.value);
            if (!code) {
                showToast('Indica o código do grupo.', 2600, 'error');
                return;
            }

            if (joinGroupSubmitBtn) {
                joinGroupSubmitBtn.disabled = true;
                joinGroupSubmitBtn.textContent = 'A entrar...';
            }

            try {
                const { data, error } = await withTimeout(
                    supabase.rpc('join_group', { p_code: code }),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao entrar no grupo.'
                );
                if (error) {
                    if (!isMissingRpcError(error)) throw error;
                    const { error: profErr } = await supabase
                        .from('profiles')
                        .update({ current_group_code: code })
                        .eq('id', currentUser.id);
                    if (profErr) throw profErr;

                    const fallbackInfo = {
                        code,
                        name: `Grupo ${code}`,
                        my_role: currentProfile?.role || 'member',
                        members_count: 1
                    };
                    await activateGroupSession(
                        { ...(currentProfile || {}), current_group_code: code },
                        fallbackInfo
                    );
                    showToast(`Entraste no grupo ${code}.`, 2600, 'volt');
                    return;
                }

                const nextProfile = {
                    ...(currentProfile || {}),
                    current_group_code: data?.code || code,
                    role: data?.my_role || 'member'
                };
                await activateGroupSession(nextProfile, data);
                showToast(`Entraste em ${data?.name || code}.`, 2600, 'volt');
            } catch (err) {
                console.error('Erro ao entrar no grupo:', err);
                showToast(err?.message || 'Grupo não encontrado.', 3200, 'error');
            } finally {
                if (joinGroupSubmitBtn) {
                    joinGroupSubmitBtn.disabled = false;
                    joinGroupSubmitBtn.textContent = 'Entrar no grupo';
                }
            }
        });
    }

    if (createGroupForm) {
        createGroupForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!supabase || !currentUser) return;
            const groupName = String(createGroupNameInput?.value || '').trim();

            if (groupName.length < 2) {
                showToast('O nome do grupo deve ter pelo menos 2 caracteres.', 2800, 'error');
                return;
            }

            if (createGroupSubmitBtn) {
                createGroupSubmitBtn.disabled = true;
                createGroupSubmitBtn.textContent = 'A criar...';
            }

            try {
                const { data, error } = await withTimeout(
                    supabase.rpc('create_group', {
                        p_name: groupName,
                        p_code: null
                    }),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao criar grupo.'
                );
                if (error) {
                    if (!isMissingRpcError(error)) throw error;
                    const fallbackCode = generateGroupCode();
                    const { error: profErr } = await supabase
                        .from('profiles')
                        .update({ current_group_code: fallbackCode })
                        .eq('id', currentUser.id);
                    if (profErr) throw profErr;

                    if (createGroupNameInput) createGroupNameInput.value = '';

                    const fallbackInfo = {
                        code: fallbackCode,
                        name: groupName,
                        my_role: 'owner',
                        members_count: 1
                    };
                    await activateGroupSession(
                        { ...(currentProfile || {}), current_group_code: fallbackCode, role: 'owner' },
                        fallbackInfo
                    );
                    showToast(
                        `Grupo criado (${fallbackCode}). Corre a migração 009 no Supabase para ativar gestão de admins.`,
                        4500,
                        'volt'
                    );
                    return;
                }

                if (createGroupNameInput) createGroupNameInput.value = '';

                const nextProfile = {
                    ...(currentProfile || {}),
                    current_group_code: data?.code || '',
                    role: 'owner'
                };
                await activateGroupSession(nextProfile, data);
                showToast(`Grupo criado · ${data?.code || ''}`, 2800, 'volt');
            } catch (err) {
                console.error('Erro ao criar grupo:', err);
                showToast(err?.message || 'Não foi possível criar o grupo.', 3200, 'error');
            } finally {
                if (createGroupSubmitBtn) {
                    createGroupSubmitBtn.disabled = false;
                    createGroupSubmitBtn.textContent = 'Criar grupo';
                }
            }
        });
    }

    // --- CAMERA, RUN TRACKER & LEADERBOARD SHORTCUTS ---
    if (homeCameraBtn) {
        homeCameraBtn.addEventListener('click', () => {
            openCameraFlow({
                isRoulette: false,
                fromActiveRun: runTrackerController?.isActive(),
                telemetry: runTrackerController?.isActive()
                    ? runTrackerController.getLiveTelemetry()
                    : null
            });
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
            if (rewardReturnToRun && runTrackerController?.isActive()) {
                rewardReturnToRun = false;
                showView(viewRun);
            } else {
                showView(viewHome);
            }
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

    // --- ADMIN EVENT LOGIC (GESTÃO DO GRUPO) ---
    const adminBackBtn = document.getElementById('adminBackBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const adminStartBtn = document.getElementById('adminStartBtn');
    const adminGroupNameForm = document.getElementById('adminGroupNameForm');
    const adminGroupNameInput = document.getElementById('adminGroupNameInput');
    const adminSaveGroupNameBtn = document.getElementById('adminSaveGroupNameBtn');
    const adminMembersCount = document.getElementById('adminMembersCount');
    const adminMembersHint = document.getElementById('adminMembersHint');
    const adminMembersList = document.getElementById('adminMembersList');

    const adminOverviewNumber = viewAdmin?.querySelector('.admin-card-number');
    const paceItems = viewAdmin?.querySelectorAll('.admin-pace-item') || [];
    const paceCounts = viewAdmin?.querySelectorAll('.admin-pace-count') || [];
    const fillCoelho = viewAdmin?.querySelector('.fill-coelho');
    const fillMedio = viewAdmin?.querySelector('.fill-medio');
    const fillSocial = viewAdmin?.querySelector('.fill-social');
    const fillCaminhada = viewAdmin?.querySelector('.fill-caminhada');

    function renderAdminMembers(members) {
        if (!adminMembersList) return;
        const list = Array.isArray(members) ? members : [];
        if (adminMembersCount) adminMembersCount.textContent = String(list.length);

        const isOwner = isGroupOwnerRole(getEffectiveRole());
        if (adminMembersHint) {
            adminMembersHint.textContent = isOwner
                ? 'Como criador, podes dar acesso de admin a outros corredores ou removê-los do grupo.'
                : 'Apenas o criador do grupo pode dar ou retirar acesso de admin.';
        }

        adminMembersList.innerHTML = '';
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'admin-sched-empty';
            empty.textContent = 'Sem outros corredores no grupo.';
            adminMembersList.appendChild(empty);
            return;
        }

        list.forEach((m) => {
            const row = document.createElement('div');
            row.className = 'admin-member-row';

            const left = document.createElement('div');
            left.className = 'admin-member-left';

            const avatar = document.createElement('div');
            avatar.className = 'admin-member-avatar';
            const cfg = getSavedAvatarConfig({ avatar_config: m.avatar_config, avatar_url: m.avatar_url });
            renderAvatarInto(avatar, cfg, m.full_name || 'Atleta');

            const info = document.createElement('div');
            info.className = 'admin-member-info';

            const nameEl = document.createElement('div');
            nameEl.className = 'admin-member-name';
            nameEl.textContent = m.id === currentUser?.id ? `${m.full_name} (Tu)` : m.full_name || 'Atleta';

            const paceStr = formatPaceFromSeconds(m.pace_avg);
            const subEl = document.createElement('div');
            subEl.className = 'admin-member-sub';
            subEl.textContent = [getRoleLabel(m.role), paceStr ? `${paceStr}/km` : '']
                .filter(Boolean)
                .join(' · ');

            info.append(nameEl, subEl);
            left.append(avatar, info);

            const actions = document.createElement('div');
            actions.className = 'admin-member-actions';

            const memberIsOwner = isGroupOwnerRole(m.role);
            const isSelf = m.id === currentUser?.id;

            if (isOwner && !memberIsOwner && !isSelf) {
                const isMemberAdmin = m.role === 'admin';
                const roleBtn = document.createElement('button');
                roleBtn.type = 'button';
                roleBtn.className = `admin-role-btn${isMemberAdmin ? ' is-admin' : ''}`;
                roleBtn.textContent = isMemberAdmin ? 'Tirar admin' : 'Dar admin';
                roleBtn.addEventListener('click', async () => {
                    roleBtn.disabled = true;
                    const nextRole = isMemberAdmin ? 'member' : 'admin';
                    try {
                        const { error } = await supabase.rpc('set_member_role', {
                            p_target_user_id: m.id,
                            p_new_role: nextRole
                        });
                        if (error) throw error;
                        showToast(
                            nextRole === 'admin'
                                ? `${m.full_name} agora é admin.`
                                : `${m.full_name} passou a corredor.`,
                            2400,
                            'volt'
                        );
                        invalidateTabCache('group');
                        loadAdminMembers();
                    } catch (err) {
                        console.error('Erro ao alterar papel do corredor:', err);
                        showToast(
                            isMissingRpcError(err)
                                ? 'Corre a migração 009 no SQL Editor do Supabase para gerir admins.'
                                : err?.message || 'Não foi possível atualizar permissões.',
                            3200,
                            'error'
                        );
                        roleBtn.disabled = false;
                    }
                });

                const removeBtn = document.createElement('button');
                removeBtn.type = 'button';
                removeBtn.className = 'admin-remove-btn';
                removeBtn.setAttribute('aria-label', `Remover ${m.full_name}`);
                removeBtn.textContent = '✕';
                removeBtn.addEventListener('click', async () => {
                    const ok = window.confirm(`Remover ${m.full_name} do grupo?`);
                    if (!ok) return;
                    removeBtn.disabled = true;
                    try {
                        const { error } = await supabase.rpc('remove_group_member', {
                            p_target_user_id: m.id
                        });
                        if (error) throw error;
                        showToast(`${m.full_name} removido do grupo.`, 2400, 'light');
                        invalidateTabCache('home', 'group');
                        loadAdminMembers();
                        loadAdminStats();
                    } catch (err) {
                        console.error('Erro ao remover corredor:', err);
                        showToast(
                            isMissingRpcError(err)
                                ? 'Corre a migração 009 no SQL Editor do Supabase para remover corredores.'
                                : err?.message || 'Não foi possível remover o corredor.',
                            3200,
                            'error'
                        );
                        removeBtn.disabled = false;
                    }
                });

                actions.append(roleBtn, removeBtn);
            } else {
                const rolePill = document.createElement('span');
                rolePill.className = 'group-item-tag';
                rolePill.textContent = getRoleLabel(m.role);
                actions.appendChild(rolePill);
            }

            row.append(left, actions);
            adminMembersList.appendChild(row);
        });
    }

    async function loadAdminMembers() {
        if (!supabase || !adminMembersList) return;
        try {
            const { data, error } = await supabase.rpc('get_group_members');
            if (!error && Array.isArray(data)) {
                renderAdminMembers(data);
            }
        } catch (err) {
            console.warn('Erro ao carregar corredores na gestão:', err);
        }
    }

    if (adminGroupNameForm) {
        adminGroupNameForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!supabase) return;
            const nextName = String(adminGroupNameInput?.value || '').trim();
            if (nextName.length < 2) {
                showToast('O nome do grupo deve ter pelo menos 2 caracteres.', 2600, 'error');
                return;
            }
            if (adminSaveGroupNameBtn) {
                adminSaveGroupNameBtn.disabled = true;
                adminSaveGroupNameBtn.textContent = '...';
            }
            try {
                const { data, error } = await supabase.rpc('update_group_name', { p_name: nextName });
                if (error) throw error;
                if (data) currentGroupInfo = data;
                updateGroupUI(currentProfile);
                invalidateTabCache('home', 'group');
                showToast('Nome do grupo atualizado.', 2200, 'volt');
            } catch (err) {
                console.error('Erro ao atualizar nome do grupo:', err);
                showToast(
                    isMissingRpcError(err)
                        ? 'Corre a migração 009 no SQL Editor do Supabase para renomear grupos.'
                        : err?.message || 'Não foi possível guardar o nome.',
                    3200,
                    'error'
                );
            } finally {
                if (adminSaveGroupNameBtn) {
                    adminSaveGroupNameBtn.disabled = false;
                    adminSaveGroupNameBtn.textContent = 'Guardar';
                }
            }
        });
    }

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

    const adminTabTrainingBtn = document.getElementById('adminTabTrainingBtn');
    const adminTabScheduleBtn = document.getElementById('adminTabScheduleBtn');
    const adminTabMembersBtn = document.getElementById('adminTabMembersBtn');
    const adminPanelTraining = document.getElementById('adminPanelTraining');
    const adminPanelSchedule = document.getElementById('adminPanelSchedule');
    const adminPanelMembers = document.getElementById('adminPanelMembers');
    const adminBottomAction = document.getElementById('adminBottomAction');

    function setAdminTab(tab) {
        const current = tab === 'schedule' || tab === 'members' ? tab : 'training';
        const tabs = [
            { key: 'training', btn: adminTabTrainingBtn, panel: adminPanelTraining },
            { key: 'schedule', btn: adminTabScheduleBtn, panel: adminPanelSchedule },
            { key: 'members', btn: adminTabMembersBtn, panel: adminPanelMembers }
        ];
        tabs.forEach(({ key, btn, panel }) => {
            const active = key === current;
            if (btn) {
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-selected', String(active));
            }
            if (panel) panel.classList.toggle('hidden', !active);
        });
        if (adminBottomAction) {
            adminBottomAction.classList.toggle('hidden', current !== 'training');
        }
    }

    if (adminTabTrainingBtn) adminTabTrainingBtn.addEventListener('click', () => setAdminTab('training'));
    if (adminTabScheduleBtn) adminTabScheduleBtn.addEventListener('click', () => setAdminTab('schedule'));
    if (adminTabMembersBtn) adminTabMembersBtn.addEventListener('click', () => setAdminTab('members'));

    function openAdminView(initialTab = 'training') {
        if (!viewAdmin) return;
        if (!isGroupAdminRole(getEffectiveRole())) {
            showToast('Apenas o criador ou admins podem gerir o grupo.', 2600, 'error');
            return;
        }
        updateGroupUI(currentProfile);
        setAdminTab(initialTab);
        showView(viewAdmin);
        loadAdminStats();
        loadAdminMembers();
        homeDataController.load();
    }

    if (adminTriggerBtn && viewAdmin) {
        adminTriggerBtn.addEventListener('click', () => openAdminView('training'));
    }

    if (adminBackBtn) {
        adminBackBtn.addEventListener('click', () => showView(viewHome));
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

    initNativeAppLifecycle({
        onDeepLink: async (rawUrl) => {
            try {
                const parsed = new URL(rawUrl);
                const code = parsed.searchParams.get('code');
                if (code && supabase?.auth?.exchangeCodeForSession) {
                    await supabase.auth.exchangeCodeForSession(code);
                    return;
                }
                if (parsed.hash && parsed.hash.includes('access_token') && supabase?.auth?.setSession) {
                    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
                    const accessToken = hashParams.get('access_token');
                    const refreshToken = hashParams.get('refresh_token');
                    if (accessToken && refreshToken) {
                        await supabase.auth.setSession({
                            access_token: accessToken,
                            refresh_token: refreshToken
                        });
                    }
                }
                const groupParam = sanitizeGroupCode(parsed.searchParams.get('group') || '');
                if (groupParam) {
                    sessionStorage.setItem('trexo_pending_group_code', groupParam);
                }
            } catch (err) {
                console.warn('Deep link ignorado:', err);
            }
        },
        onBackButton: () => {
            const isVisible = (el) => Boolean(el && !el.classList.contains('hidden'));
            if (isVisible(viewCamera)) {
                showView(runTrackerController.isActive() ? viewRun : viewHome);
            } else if (
                isVisible(viewAdmin) ||
                isVisible(viewProfile) ||
                isVisible(viewLeaderboard) ||
                isVisible(viewReward) ||
                isVisible(viewReveal)
            ) {
                showView(viewHome);
            } else if (isVisible(viewRun) && !runTrackerController.isActive()) {
                showView(viewHome);
            } else if (isVisible(viewFeed) || isVisible(viewGroupHub)) {
                openMainTab('home');
            }
        }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
