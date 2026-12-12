import {
    checkOAuthProviderEnabled,
    createSupabaseClient,
    formatPaceFromSeconds,
    getOAuthRedirectUrl,
    parsePaceToSeconds,
    REQUEST_TIMEOUT_MS,
    withTimeout
} from './supabase.js';
import {
    initVisualViewportSync,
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
import { createRunTrackerController, getPendingAutosavedRun } from './run.js';
import { createLiveRunController } from './live-run.js';
import { createLeaderboardController } from './leaderboard.js';
import {
    addKmToActiveShoe,
    createProfileHubController,
    exportTrainingToIcs,
    getSavedAvatarConfig,
    renderAvatarInto
} from './profile.js';
import { initNativeAppLifecycle, isNativeApp } from './services/nativeService.js';
import { notificationService } from './services/notificationService.js';

initVisualViewportSync();
registerServiceWorker();

function migrateAndPurgeLegacyStorage() {
    try {
        // Migra chaves antigas da marca anterior para trexo_* sem perder histórico/preferências
        const migrations = [
            ['treximo_avatar_config', 'trexo_avatar_config'],
            ['treximo_personal_records', 'trexo_personal_records'],
            ['treximo_shoes_v1', 'trexo_shoes_v1'],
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
        localStorage.removeItem('treximo_theme');
        localStorage.removeItem('treximo_theme_v2');
        localStorage.removeItem('trexo_theme_v2');
        document.documentElement.removeAttribute('data-theme');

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
    let splashCompleted = false;
    const appBootTs = Date.now();
    const MIN_SPLASH_MS = 2200;
    let authResolved = false;
    let isEditingProfile = false;
    let latestGroupPhotoUrl = '';
    let latestCaptureMeta = null;
    let rewardReturnToRun = false;
    let currentSelectedPace = '';
    let rouletteChannel = null;
    let autosaveRecoveryPrompted = false;
    let isCheckInSaving = false;

    function isApplePrivateRelayEmail(email) {
        return /@privaterelay\.appleid\.com$/i.test(String(email || '').trim());
    }

    function extractEmailDisplayFallback(email) {
        const raw = String(email || '').trim();
        if (!raw || isApplePrivateRelayEmail(raw)) return '';
        return raw.split('@')[0] || '';
    }

    function getActiveUserName() {
        const meta = currentUser?.user_metadata || {};
        const combinedMetaName = [
            meta.first_name || meta.given_name || '',
            meta.last_name || meta.family_name || ''
        ]
            .map((p) => String(p).trim())
            .filter(Boolean)
            .join(' ');
        return (
            currentProfile?.full_name ||
            meta.full_name ||
            meta.name ||
            combinedMetaName ||
            meta.nickname ||
            extractEmailDisplayFallback(currentUser?.email) ||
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
    function commitShowView(viewElement) {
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
        if (viewLoading) viewLoading.classList.remove('is-fading-out');
        activeView = viewElement;

        showViewTimer = setTimeout(() => {
            viewElement.classList.remove('hidden');
        }, 40);
    }

    function showView(viewElement, { skipSplashDelay = false } = {}) {
        if (!viewElement) return;
        if (!splashCompleted && activeView === viewLoading && viewElement !== viewLoading && !skipSplashDelay) {
            const elapsed = Date.now() - appBootTs;
            const remaining = Math.max(0, MIN_SPLASH_MS - elapsed);
            clearTimeout(showViewTimer);
            showViewTimer = setTimeout(() => {
                splashCompleted = true;
                if (viewLoading) viewLoading.classList.add('is-fading-out');
                showViewTimer = setTimeout(() => {
                    commitShowView(viewElement);
                }, 340);
            }, remaining);
            return;
        }
        splashCompleted = true;
        commitShowView(viewElement);
    }

    function openCameraFlow(options = {}) {
        showView(viewCamera);
        cameraController.open(options);
    }

    function openRewardView(photoUrl) {
        const cleanUrl =
            typeof photoUrl === 'string' && /^(https?:\/\/|data:image\/(jpeg|jpg|png|webp);base64,)/i.test(photoUrl.trim())
                ? photoUrl.trim()
                : '';
        latestGroupPhotoUrl = cleanUrl;
        const rewardImg = document.getElementById('rewardImage');
        if (rewardImg && cleanUrl) {
            rewardImg.src = cleanUrl;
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

            if (!autosaveRecoveryPrompted) {
                autosaveRecoveryPrompted = true;
                const pendingRun = getPendingAutosavedRun();
                if (pendingRun && !runTrackerController.isActive()) {
                    const kmLabel = Number(pendingRun.distanceKm || 0).toFixed(2);
                    const shouldRestore = window.confirm(
                        `Encontrámos uma corrida em curso (${kmLabel} km). Queres retomar?`
                    );
                    if (shouldRestore) {
                        runTrackerController.restoreFromAutosave(pendingRun);
                        showView(viewRun);
                    } else {
                        runTrackerController.discardAutosave();
                    }
                }
            }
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

        const meta = user.user_metadata || {};
        const rawFullName = String(meta.full_name || meta.name || '').trim();
        let firstName = String(meta.first_name || meta.given_name || '').trim();
        let lastName = String(meta.last_name || meta.family_name || '').trim();
        if (!firstName && !lastName && rawFullName) {
            const nameParts = rawFullName.split(/\s+/).filter(Boolean);
            firstName = nameParts[0] || '';
            lastName = nameParts.slice(1).join(' ');
        }
        const combinedName = [firstName, lastName].filter(Boolean).join(' ');
        const emailFallback = extractEmailDisplayFallback(user.email);
        const uName =
            rawFullName ||
            combinedName ||
            String(meta.nickname || '').trim() ||
            emailFallback ||
            'Atleta';
        const safeUsername =
            String(meta.nickname || '').trim() ||
            emailFallback ||
            `atleta_${String(user.id).replace(/-/g, '').slice(0, 8)}`;

        const baseStarter = {
            id: user.id,
            full_name: uName,
            avatar_url: meta.avatar_url || meta.picture || '',
            username: safeUsername,
            pace_avg: 330,
            athlete_level: meta.athlete_level || 'Intermédio',
            current_group_code: '',
            role: 'member'
        };
        const extendedStarter = {
            ...baseStarter,
            first_name: firstName,
            last_name: lastName,
            nickname: String(meta.nickname || firstName || '').trim(),
            nationality: String(meta.nationality || '').trim(),
            birth_date: meta.birth_date || null
        };

        try {
            let { error } = await withTimeout(
                supabase.from('profiles').insert(extendedStarter),
                REQUEST_TIMEOUT_MS,
                'Timeout ao inicializar perfil.'
            );
            if (error && /first_name|last_name|nickname|nationality|birth_date/i.test(String(error.message || ''))) {
                const retry = await withTimeout(
                    supabase.from('profiles').insert({ ...baseStarter, height_cm: 175, weight_kg: 70 }),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao inicializar perfil.'
                );
                error = retry.error;
            }
            if (!error || error.code === '23505') {
                return (await checkUserProfile(user.id)) || extendedStarter;
            }
        } catch (err) {
            console.warn('Não foi possível criar perfil inicial automático:', err);
        }
        return extendedStarter;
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

    function formatOAuthErrorMessage(rawError) {
        const msg = String(rawError || '').trim();
        if (/provider is not enabled|unsupported provider/i.test(msg)) {
            return 'Ativa primeiro este método de login em Supabase → Authentication → Providers.';
        }
        if (/access_denied|user_cancelled_authorize/i.test(msg)) {
            return 'Autenticação cancelada.';
        }
        return `Erro na autenticação: ${msg}`;
    }

    // Surface any OAuth error returned by Apple/Google/Supabase in URL query or hash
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
            showToast(formatOAuthErrorMessage(oauthError), 5000, 'error');
            window.history.replaceState({}, document.title, window.location.pathname);
        }
    })();

    // DEV-only screen preview (?preview=login|profile-setup|group-setup|home|feed|group|camera|reward|reveal|run|leaderboard|profile|admin)
    const devPreviewTarget = import.meta.env.DEV
        ? String(new URLSearchParams(window.location.search).get('preview') || '')
              .trim()
              .toLowerCase()
        : '';

    const devPreviewMap = import.meta.env.DEV
        ? {
              splash: viewLoading,
              login: viewOnboarding,
              onboarding: viewOnboarding,
              'profile-setup': viewCompleteProfile,
              'group-setup': viewGroupSetup,
              home: viewHome,
              feed: viewFeed,
              group: viewGroup,
              camera: viewCamera,
              reward: viewReward,
              reveal: viewReveal,
              run: viewRun,
              leaderboard: viewLeaderboard,
              profile: viewProfile,
              admin: viewAdmin
          }
        : null;

    let isPasswordRecoveryFlow =
        window.location.hash.includes('type=recovery') ||
        new URLSearchParams(window.location.search).get('type') === 'recovery';

    if (devPreviewTarget && devPreviewMap?.[devPreviewTarget]) {
        authResolved = true;
        const target = devPreviewMap[devPreviewTarget];
        if (devPreviewTarget === 'splash') {
            splashCompleted = true;
            commitShowView(viewLoading);
        } else if (devPreviewTarget === 'login' || devPreviewTarget === 'onboarding') {
            // Plays the full T -> Trexo splash intro and transitions smoothly into Login
            showView(viewOnboarding);
        } else {
            showView(target, { skipSplashDelay: true });
        }
    } else if (!supabase) {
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
                if (event === 'PASSWORD_RECOVERY' || (session && isPasswordRecoveryFlow)) {
                    isPasswordRecoveryFlow = true;
                    currentUser = session?.user || null;
                    setAuthMode('reset');
                    showView(viewOnboarding);
                    return;
                }

                if (event === 'TOKEN_REFRESHED' && session) {
                    currentUser = session.user;
                    return;
                }

                if (!session) {
                    activeBootUserId = null;
                    inFlightBootUserId = null;
                    autosaveRecoveryPrompted = false;
                    currentUser = null;
                    currentProfile = null;
                    currentGroupInfo = null;
                    latestGroupPhotoUrl = '';
                    notificationService.cancelTrainingReminder();
                    if (runTrackerController.isActive()) {
                        runTrackerController.reset();
                    }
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
                    const aBtn = document.getElementById('loginAppleBtn');
                    if (aBtn) aBtn.disabled = false;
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
            .subscribe();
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
    const authTitleEl = document.getElementById('authTitle');
    const authLoginFields = document.getElementById('authLoginFields');
    const authRegisterFields = document.getElementById('authRegisterFields');
    const authForgotFields = document.getElementById('authForgotFields');
    const authResetFields = document.getElementById('authResetFields');
    const authForm = document.getElementById('authForm');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const regFirstName = document.getElementById('regFirstName');
    const regLastName = document.getElementById('regLastName');
    const regNickname = document.getElementById('regNickname');
    const regNationality = document.getElementById('regNationality');
    const regBirthDate = document.getElementById('regBirthDate');
    const regAthleteLevel = document.getElementById('regAthleteLevel');
    const regEmail = document.getElementById('regEmail');
    const regPassword = document.getElementById('regPassword');
    const regPwdStrength = document.getElementById('regPwdStrength');
    const forgotEmail = document.getElementById('forgotEmail');
    const resetNewPassword = document.getElementById('resetNewPassword');
    const resetConfirmPassword = document.getElementById('resetConfirmPassword');
    const resetPwdStrength = document.getElementById('resetPwdStrength');
    const loginSocialRow = document.getElementById('loginSocialRow');
    const forgotPasswordBtn = document.getElementById('forgotPasswordBtn');
    const rememberMeCheckbox = document.getElementById('rememberMeCheckbox');
    const loginEmailBtn = document.getElementById('loginEmailBtn');
    const registerEmailBtn = document.getElementById('registerEmailBtn');
    const loginGoogleBtn = document.getElementById('loginGoogleBtn');
    const loginAppleBtn = document.getElementById('loginAppleBtn');

    let authMode = 'login'; // 'login' | 'register' | 'forgot' | 'reset'

    if (rememberMeCheckbox) {
        const savedEmail = localStorage.getItem('trexo_remembered_email') || '';
        if (savedEmail && authEmail && !authEmail.value) {
            authEmail.value = savedEmail;
        }
    }

    const WEAK_PASSWORDS = new Set([
        '12345678',
        '123456789',
        '87654321',
        'password',
        'password1',
        'qwerty123',
        'qwertyui',
        'portugal1',
        'trexo123'
    ]);

    function evaluatePasswordSecurity(rawPwd, emailHint = '') {
        const pwd = String(rawPwd || '');
        if (!pwd) {
            return {
                isValid: false,
                level: 0,
                hint: 'Mín. 8 caracteres, maiúscula, minúscula e número'
            };
        }

        const hasLength = pwd.length >= 8;
        const hasLower = /[a-z]/.test(pwd);
        const hasUpper = /[A-Z]/.test(pwd);
        const hasNumber = /\d/.test(pwd);
        const hasExtra = pwd.length >= 11 || /[^A-Za-z0-9]/.test(pwd);

        const emailLocal = String(emailHint || '').split('@')[0].toLowerCase();
        const lowerPwd = pwd.toLowerCase();
        const isTrivial =
            WEAK_PASSWORDS.has(lowerPwd) ||
            /^([a-zA-Z0-9])\1{5,}$/.test(pwd) ||
            (emailLocal.length >= 4 && lowerPwd === emailLocal);

        const missing = [];
        if (!hasLength) missing.push('8+ caracteres');
        if (!hasUpper) missing.push('1 maiúscula');
        if (!hasLower) missing.push('1 minúscula');
        if (!hasNumber) missing.push('1 número');

        if (missing.length > 0) {
            const passedCount = 4 - missing.length;
            return {
                isValid: false,
                level: passedCount >= 3 ? 2 : 1,
                hint: `Falta: ${missing.join(' · ')}`
            };
        }

        if (isTrivial) {
            return {
                isValid: false,
                level: 1,
                hint: 'Escolhe uma password menos óbvia'
            };
        }

        return {
            isValid: true,
            level: 3,
            hint: hasExtra ? 'Password forte' : 'Password segura'
        };
    }

    function updatePasswordMeter(meterEl, pwd, emailHint = '') {
        if (!meterEl) return;
        const res = evaluatePasswordSecurity(pwd, emailHint);
        if (res.level > 0) {
            meterEl.dataset.level = String(res.level);
        } else {
            delete meterEl.dataset.level;
        }
        const hintEl = meterEl.querySelector('.pwd-strength-hint');
        if (hintEl) hintEl.textContent = res.hint;
    }

    if (regPassword) {
        const refreshRegMeter = () =>
            updatePasswordMeter(regPwdStrength, regPassword.value, regEmail?.value);
        regPassword.addEventListener('input', refreshRegMeter);
        regEmail?.addEventListener('input', () => {
            if (regPassword.value) refreshRegMeter();
        });
    }

    if (resetNewPassword) {
        resetNewPassword.addEventListener('input', () =>
            updatePasswordMeter(resetPwdStrength, resetNewPassword.value, currentUser?.email || '')
        );
    }

    // Show / Hide password toggles
    document.querySelectorAll('[data-toggle-pwd]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.togglePwd);
            if (!input) return;
            const showing = input.type === 'text';
            input.type = showing ? 'password' : 'text';
            btn.textContent = showing ? 'Mostrar' : 'Ocultar';
            btn.setAttribute('aria-label', showing ? 'Mostrar password' : 'Ocultar password');
        });
    });

    // Keep select placeholders styled identically to text input placeholders
    [regNationality, regAthleteLevel].forEach((sel) => {
        if (!sel) return;
        const syncEmpty = () => sel.classList.toggle('is-empty', !sel.value);
        syncEmpty();
        sel.addEventListener('change', syncEmpty);
    });

    // Auto-format DD/MM/AAAA smoothly while typing birth date
    if (regBirthDate) {
        regBirthDate.addEventListener('input', () => {
            const digits = regBirthDate.value.replace(/\D/g, '').slice(0, 8);
            let formatted = digits;
            if (digits.length > 4) {
                formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
            } else if (digits.length > 2) {
                formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
            }
            regBirthDate.value = formatted;
        });
    }

    function parseBirthDateToIso(raw) {
        const m = String(raw || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!m) return null;
        const day = Number(m[1]);
        const month = Number(m[2]);
        const year = Number(m[3]);
        const currentYear = new Date().getFullYear();
        if (year < 1920 || year > currentYear - 8 || month < 1 || month > 12 || day < 1 || day > 31) {
            return null;
        }
        const check = new Date(year, month - 1, day);
        if (
            check.getFullYear() !== year ||
            check.getMonth() !== month - 1 ||
            check.getDate() !== day
        ) {
            return null;
        }
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    function setAuthMode(nextMode) {
        authMode = ['login', 'register', 'forgot', 'reset'].includes(nextMode) ? nextMode : 'login';
        syncAuthModeUI();
    }

    function syncAuthModeUI() {
        const isLogin = authMode === 'login';
        const isRegister = authMode === 'register';
        const isForgot = authMode === 'forgot';
        const isReset = authMode === 'reset';

        if (authTitleEl) {
            authTitleEl.textContent = isRegister
                ? 'Junta-te ao ritmo'
                : isForgot
                  ? 'Recuperar password'
                  : isReset
                    ? 'Nova password'
                    : 'Entra na tua conta';
        }

        if (authLoginFields) authLoginFields.classList.toggle('hidden', !isLogin);
        if (authRegisterFields) authRegisterFields.classList.toggle('hidden', !isRegister);
        if (authForgotFields) authForgotFields.classList.toggle('hidden', !isForgot);
        if (authResetFields) authResetFields.classList.toggle('hidden', !isReset);
        if (loginSocialRow) loginSocialRow.classList.toggle('hidden', isForgot || isReset);

        if (loginEmailBtn) {
            loginEmailBtn.textContent = isRegister
                ? 'Criar conta'
                : isForgot
                  ? 'Enviar link'
                  : isReset
                    ? 'Guardar password'
                    : 'Entrar';
        }
        if (registerEmailBtn) {
            registerEmailBtn.classList.toggle('hidden', isReset);
            registerEmailBtn.textContent = isLogin
                ? 'Criar conta'
                : isForgot
                  ? 'Voltar ao login'
                  : 'Já tenho conta';
        }
    }

    if (
        window.location.hash.includes('type=recovery') ||
        new URLSearchParams(window.location.search).get('type') === 'recovery' ||
        (import.meta.env.DEV && new URLSearchParams(window.location.search).get('mode') === 'reset')
    ) {
        setAuthMode('reset');
    }

    if (forgotPasswordBtn) {
        forgotPasswordBtn.addEventListener('click', () => {
            if (forgotEmail && authEmail?.value.trim()) {
                forgotEmail.value = authEmail.value.trim();
            }
            notificationService.impact('light');
            setAuthMode('forgot');
            forgotEmail?.focus();
        });
    }

    if (authForm) {
        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!supabase) {
                showToast('Sem ligação ao servidor.', 3000, 'error');
                return;
            }

            // 1. FORGOT PASSWORD FLOW -> Send recovery email link
            if (authMode === 'forgot') {
                const targetEmail = String(forgotEmail?.value || '').trim();
                if (!targetEmail || !targetEmail.includes('@')) {
                    showToast('Indica um email válido.', 2600, 'error');
                    forgotEmail?.focus();
                    return;
                }
                if (loginEmailBtn) {
                    loginEmailBtn.textContent = 'A enviar...';
                    loginEmailBtn.disabled = true;
                }
                try {
                    const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
                        redirectTo: `${getOAuthRedirectUrl()}?type=recovery`
                    });
                    if (error) throw error;
                    showToast('Link enviado! Verifica a tua caixa de email.', 4200, 'volt');
                    if (authEmail) authEmail.value = targetEmail;
                    setAuthMode('login');
                } catch (err) {
                    console.error('Erro ao recuperar password:', err);
                    showToast(err?.message || 'Não foi possível enviar o link.', 3200, 'error');
                } finally {
                    if (loginEmailBtn) {
                        loginEmailBtn.disabled = false;
                        syncAuthModeUI();
                    }
                }
                return;
            }

            // 2. RESET NEW PASSWORD FLOW -> Save new strong password after opening email link
            if (authMode === 'reset') {
                const newPwd = resetNewPassword?.value || '';
                const confirmPwd = resetConfirmPassword?.value || '';
                const sec = evaluatePasswordSecurity(newPwd, currentUser?.email || '');

                if (!sec.isValid) {
                    updatePasswordMeter(resetPwdStrength, newPwd, currentUser?.email || '');
                    showToast(`Password insegura — ${sec.hint.toLowerCase()}.`, 3200, 'error');
                    resetNewPassword?.focus();
                    return;
                }
                if (newPwd !== confirmPwd) {
                    showToast('As passwords não coincidem.', 2800, 'error');
                    resetConfirmPassword?.focus();
                    return;
                }

                if (loginEmailBtn) {
                    loginEmailBtn.textContent = 'A guardar...';
                    loginEmailBtn.disabled = true;
                }

                try {
                    isPasswordRecoveryFlow = false;
                    const { data, error } = await supabase.auth.updateUser({ password: newPwd });
                    if (error) {
                        isPasswordRecoveryFlow = true;
                        throw error;
                    }
                    window.history.replaceState({}, document.title, window.location.pathname);
                    if (resetNewPassword) resetNewPassword.value = '';
                    if (resetConfirmPassword) resetConfirmPassword.value = '';
                    updatePasswordMeter(resetPwdStrength, '');
                    showToast('Password atualizada com sucesso.', 3200, 'volt');
                    setAuthMode('login');

                    const activeUser = data?.user || currentUser;
                    if (activeUser) {
                        currentUser = activeUser;
                        const profile = await ensureUserProfileExists(activeUser);
                        if (!profile || !profile.current_group_code) {
                            currentProfile = profile;
                            openGroupSetupView({ mode: 'join', allowCancel: false });
                        } else {
                            await activateGroupSession(profile);
                        }
                    }
                } catch (err) {
                    console.error('Erro ao definir nova password:', err);
                    showToast(err?.message || 'Não foi possível atualizar a password.', 3400, 'error');
                } finally {
                    if (loginEmailBtn) {
                        loginEmailBtn.disabled = false;
                        syncAuthModeUI();
                    }
                }
                return;
            }

            // 3. LOGIN OR REGISTER FLOW
            const isRegister = authMode === 'register';
            const email = (isRegister ? regEmail?.value : authEmail?.value || '').trim();
            const password = isRegister ? regPassword?.value : authPassword?.value;

            let regPayload = null;
            if (isRegister) {
                const firstName = String(regFirstName?.value || '').trim();
                const lastName = String(regLastName?.value || '').trim();
                const nickname = String(regNickname?.value || '').trim();
                const nationality = String(regNationality?.value || '').trim();
                const birthRaw = String(regBirthDate?.value || '').trim();
                const birthIso = parseBirthDateToIso(birthRaw);
                const athleteLevel = String(regAthleteLevel?.value || '').trim() || 'Intermédio';

                if (!firstName || !lastName) {
                    showToast('Preenche o teu nome e apelido.', 2600, 'error');
                    (!firstName ? regFirstName : regLastName)?.focus();
                    return;
                }
                if (!nickname) {
                    showToast('Indica a tua alcunha.', 2600, 'error');
                    regNickname?.focus();
                    return;
                }
                if (!nationality) {
                    showToast('Seleciona a tua nacionalidade.', 2600, 'error');
                    regNationality?.focus();
                    return;
                }
                if (!birthIso) {
                    showToast('Indica a data de nascimento (DD/MM/AAAA).', 2800, 'error');
                    regBirthDate?.focus();
                    return;
                }

                regPayload = {
                    full_name: [firstName, lastName].filter(Boolean).join(' '),
                    first_name: firstName,
                    last_name: lastName,
                    nickname,
                    nationality,
                    birth_date: birthIso,
                    athlete_level: athleteLevel
                };
            }

            if (!email || !password) {
                showToast('Preenche o email e a password.', 3000, 'error');
                return;
            }

            if (isRegister) {
                const sec = evaluatePasswordSecurity(password, email);
                if (!sec.isValid) {
                    updatePasswordMeter(regPwdStrength, password, email);
                    showToast(`Password insegura — ${sec.hint.toLowerCase()}.`, 3200, 'error');
                    regPassword?.focus();
                    return;
                }
            }

            if (!isRegister) {
                if (rememberMeCheckbox?.checked) {
                    localStorage.setItem('trexo_remembered_email', email);
                } else {
                    localStorage.removeItem('trexo_remembered_email');
                }
            }

            if (loginEmailBtn) {
                loginEmailBtn.textContent = isRegister ? 'A criar conta...' : 'A entrar...';
                loginEmailBtn.disabled = true;
            }

            try {
                if (isRegister) {
                    const { error } = await supabase.auth.signUp({
                        email,
                        password,
                        options: { data: regPayload }
                    });
                    if (error) throw error;
                    showToast('Conta criada! Verifica o teu email.', 4000, 'volt');
                    setAuthMode('login');
                    if (authEmail) authEmail.value = email;
                } else {
                    const { error } = await supabase.auth.signInWithPassword({ email, password });
                    if (error) throw error;
                }
            } catch (err) {
                console.error(isRegister ? 'Erro no registo:' : 'Erro no login por email:', err);
                showToast(
                    err.message || (isRegister ? 'Erro ao criar conta.' : 'Credenciais inválidas.'),
                    3500,
                    'error'
                );
            } finally {
                if (loginEmailBtn) {
                    loginEmailBtn.disabled = false;
                    syncAuthModeUI();
                }
            }
        });
    }

    if (registerEmailBtn) {
        registerEmailBtn.addEventListener('click', () => {
            notificationService.impact('light');
            setAuthMode(authMode === 'login' ? 'register' : 'login');
        });
    }

    async function startSocialOAuth(provider, btnEl) {
        if (!supabase) {
            showToast('Sem ligação ao servidor.', 3000, 'error');
            return;
        }
        const label = provider === 'apple' ? 'Apple' : 'Google';
        if (btnEl) btnEl.disabled = true;
        notificationService.impact('light');

        try {
            const enabled = await checkOAuthProviderEnabled(provider);
            if (enabled === false) {
                showToast(
                    `Ativa o provider ${label} no painel do Supabase (Authentication → Providers → ${label}).`,
                    4600,
                    'error'
                );
                if (btnEl) btnEl.disabled = false;
                return;
            }

            const native = isNativeApp();
            const oauthOptions = {
                redirectTo: getOAuthRedirectUrl(),
                skipBrowserRedirect: native
            };
            if (provider === 'apple') {
                oauthOptions.scopes = 'name email';
            }

            const { data, error } = await supabase.auth.signInWithOAuth({
                provider,
                options: oauthOptions
            });
            if (error) throw error;

            if (native && data?.url) {
                window.open(data.url, '_system');
                setTimeout(() => {
                    if (btnEl) btnEl.disabled = false;
                }, 1500);
            }
        } catch (err) {
            console.error(`Erro no login com ${label}:`, err);
            showToast(formatOAuthErrorMessage(err?.message || `Falha ao iniciar sessão com ${label}.`), 3800, 'error');
            if (btnEl) btnEl.disabled = false;
        }
    }

    if (loginGoogleBtn) {
        loginGoogleBtn.addEventListener('click', () => startSocialOAuth('google', loginGoogleBtn));
    }

    if (loginAppleBtn) {
        loginAppleBtn.addEventListener('click', () => startSocialOAuth('apple', loginAppleBtn));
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
    function classifyPaceBucket(paceText) {
        const s = String(paceText || '').toLowerCase();
        if (s.includes('coelho') || s.includes('4:30')) return 'coelho';
        if (s.includes('médio') || s.includes('medio') || s.includes('5:00')) return 'medio';
        if (s.includes('social') || s.includes('6:30')) return 'social';
        if (s.includes('caminhada')) return 'caminhada';
        return '';
    }

    function updateHomePaceCounts(checkinsList) {
        const counts = { coelho: 0, medio: 0, social: 0, caminhada: 0 };
        (checkinsList || []).forEach((c) => {
            const bucket = classifyPaceBucket(c.pace);
            if (bucket && bucket in counts) counts[bucket]++;
        });
        homePaceBtns.forEach((btn) => {
            const bucket = btn.dataset.paceBucket || classifyPaceBucket(btn.dataset.pace);
            const pill = btn.querySelector('.pace-count-pill');
            if (!pill) return;
            const n = counts[bucket] || 0;
            if (n > 0) {
                pill.textContent = n === 1 ? '1 vai' : `${n} vão`;
                pill.classList.remove('hidden');
            } else {
                pill.textContent = '';
                pill.classList.add('hidden');
            }
        });
    }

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

        updateHomePaceCounts(homeDataController.getCurrentCheckins());

        const gCode = getActiveGroupCode();
        if (supabase && gCode && gCode !== 'NO_GROUP') {
            supabase
                .from('checkins')
                .select('pace')
                .eq('group_code', gCode)
                .then(({ data, error }) => {
                    if (!error && Array.isArray(data)) {
                        updateHomePaceCounts(data);
                    }
                })
                .catch(() => {});
        }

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
            if (isCheckInSaving) return;
            isCheckInSaving = true;
            const prevPace = currentSelectedPace;
            notificationService.impact('light');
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
                notificationService.cancelTrainingReminder();
                invalidateTabCache('home', 'group');
                homeDataController.load();
                showToast('Presença cancelada.', 2500, 'light');
            } catch (err) {
                console.error('Erro ao cancelar check-in:', err);
                setCheckedInState(prevPace);
                showToast('Erro ao cancelar presença.', 3000, 'error');
            } finally {
                isCheckInSaving = false;
            }
        });
    }

    homePaceBtns.forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (!homeInButton || isCheckInSaving) return;
            isCheckInSaving = true;

            const wasCheckedIn = homeInButton.classList.contains('checked-in');
            const prevPace = currentSelectedPace;
            const selectedPace = btn.dataset.pace || btn.textContent.trim();

            notificationService.impact('medium');
            closeHomeModal();
            setCheckedInState(selectedPace);

            try {
                const uName = getActiveUserName();
                const gCode = getActiveGroupCode();
                if (!currentUser) throw new Error('Sessão inválida.');

                if (wasCheckedIn) {
                    const { data: updatedRows, error } = await supabase
                        .from('checkins')
                        .update({ pace: selectedPace, name: uName })
                        .eq('group_code', gCode)
                        .eq('user_id', currentUser.id)
                        .select('id');
                    if (error) throw error;
                    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
                        const { error: insertErr } = await supabase.from('checkins').insert([
                            {
                                user_id: currentUser.id,
                                pace: selectedPace,
                                name: uName,
                                group_code: gCode
                            }
                        ]);
                        if (insertErr) throw insertErr;
                    }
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

                notificationService.scheduleTrainingReminder(homeDataController.getCurrentTraining());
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
            } finally {
                isCheckInSaving = false;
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
    let touchStartTs = 0;
    let touchBlocked = false;

    document.addEventListener(
        'touchstart',
        (e) => {
            if (e.touches.length !== 1) {
                touchBlocked = true;
                return;
            }
            const target = e.target;
            const hasOpenModal = Boolean(
                document.querySelector(
                    '.home-bottom-sheet.is-open, .feed-comments-sheet.is-open, .group-poll-sheet.is-open, .invite-modal-card.is-open'
                )
            );
            touchBlocked =
                hasOpenModal ||
                Boolean(
                    target.closest(
                        'input, textarea, select, .home-schedule-strip, .group-quick-chips, .feed-scope-toggle, .group-segment, .poll-card, .home-pace-options'
                    )
                );
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchStartTs = Date.now();
        },
        { passive: true }
    );

    document.addEventListener(
        'touchcancel',
        () => {
            touchBlocked = true;
        },
        { passive: true }
    );

    document.addEventListener(
        'touchend',
        (e) => {
            if (touchBlocked || e.changedTouches.length !== 1) return;
            if (activeView !== viewFeed && activeView !== viewHome && activeView !== viewGroup) return;

            const elapsed = Date.now() - touchStartTs;
            if (elapsed > 650) return;

            const dx = e.changedTouches[0].clientX - touchStartX;
            const dy = e.changedTouches[0].clientY - touchStartY;

            if (Math.abs(dx) < 64 || Math.abs(dy) > 55 || Math.abs(dx) < Math.abs(dy) * 1.65) return;

            if (dx < 0) {
                // Swipe left -> go right (FY -> INÍCIO -> GRUPO)
                if (activeView === viewFeed) {
                    notificationService.impact('light');
                    openMainTab('home');
                } else if (activeView === viewHome) {
                    notificationService.impact('light');
                    openMainTab('group');
                }
            } else {
                // Swipe right -> go left (GRUPO -> INÍCIO -> FY)
                if (activeView === viewGroup) {
                    notificationService.impact('light');
                    openMainTab('home');
                } else if (activeView === viewHome) {
                    notificationService.impact('light');
                    openMainTab('feed');
                }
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
                const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
                const oauthError =
                    parsed.searchParams.get('error_description') ||
                    hashParams.get('error_description') ||
                    parsed.searchParams.get('error') ||
                    hashParams.get('error');
                if (oauthError) {
                    showToast(formatOAuthErrorMessage(oauthError), 4600, 'error');
                    return;
                }
                const isRecoveryLink =
                    parsed.searchParams.get('type') === 'recovery' ||
                    parsed.hash.includes('type=recovery');
                if (isRecoveryLink) {
                    isPasswordRecoveryFlow = true;
                    setAuthMode('reset');
                }
                const code = parsed.searchParams.get('code');
                if (code && supabase?.auth?.exchangeCodeForSession) {
                    await supabase.auth.exchangeCodeForSession(code);
                    return;
                }
                if (parsed.hash && parsed.hash.includes('access_token') && supabase?.auth?.setSession) {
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
            } else if (isVisible(viewFeed) || isVisible(viewGroup)) {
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
