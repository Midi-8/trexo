// Camera & BeReal Capture Controller (Uses Capacitor-ready cameraService, timerService & IndexedDB offlineQueueService)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast, updateOfflineSyncBadge } from './ui.js';
import { incrementPhotosTakenCount } from './leaderboard.js';
import { cameraService } from './services/cameraService.js';
import { notificationService } from './services/notificationService.js';
import { pickChallengePrompt, timerService } from './services/timerService.js';
import { offlineQueueService } from './services/offlineQueueService.js';

export function createCameraController({
    supabase,
    getCurrentUser,
    getActiveGroupCode,
    getActiveUserName,
    getCustomMission,
    onClose,
    onPublishPost,
    onUploadSuccess,
    onQueuedOffline,
    onQueueUpdated
}) {
    const camVideoFeed = document.getElementById('camVideoFeed');
    const camCanvas = document.getElementById('camCanvas');
    const camTimerPill = document.querySelector('.cam-timer-warning');
    const camCountdownEl = document.getElementById('camCountdown');
    const camMissionTitleEl = document.getElementById('camMissionTitle');
    const camMissionTextEl = document.getElementById('camMissionText');
    const camTelemetryPillEl = document.getElementById('camTelemetryPill');
    const camShuffleMissionBtn = document.getElementById('camShuffleMissionBtn');
    const camShutterBtn = document.getElementById('camShutterBtn');
    const camFlashBtn = document.getElementById('camFlashBtn');
    const camDualBtn = document.getElementById('camDualBtn');
    const camFlipBtn = document.getElementById('camFlipBtn');
    const camGalleryBtn = document.getElementById('camGalleryBtn');
    const camGalleryInput = document.getElementById('camGalleryInput');
    const camCloseBtn = document.getElementById('camCloseBtn');
    const camFlashOverlay = document.getElementById('camFlashOverlay');
    const camLoadingOverlay = document.getElementById('camLoadingOverlay');
    const camLoadingText = camLoadingOverlay?.querySelector('p');

    let cameraStream = null;
    let streamSessionSeq = 0;
    let currentFacingMode = 'environment';
    let isTorchOn = false;
    let isDualMode = localStorage.getItem('trexo_cam_dual_v1') !== 'false';
    let isCapturing = false;

    function syncDualBtnUI() {
        if (!camDualBtn) return;
        camDualBtn.classList.toggle('active', isDualMode);
        camDualBtn.textContent = isDualMode ? '2x' : '1x';
        camDualBtn.setAttribute('aria-pressed', String(isDualMode));
    }

    syncDualBtnUI();

    if (camDualBtn) {
        camDualBtn.addEventListener('click', () => {
            if (isCapturing) return;
            isDualMode = !isDualMode;
            localStorage.setItem('trexo_cam_dual_v1', String(isDualMode));
            syncDualBtnUI();
            notificationService.impact('light');
            showToast(isDualMode ? 'Câmara dupla ativada.' : 'Câmara simples ativada.', 1800, 'light');
        });
    }

    async function captureSecondaryFrame(oppositeFacing) {
        if (!cameraService.isStreamSupported() || !camVideoFeed || !camCanvas) return null;
        let secondStream = null;
        try {
            secondStream = await withTimeout(
                cameraService.openStream({ facingMode: oppositeFacing }),
                2200,
                'Timeout segunda câmara.'
            );
            camVideoFeed.srcObject = secondStream;
            await new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    setTimeout(resolve, 320);
                };
                if (camVideoFeed.readyState >= 2 && camVideoFeed.videoWidth > 0) {
                    finish();
                    return;
                }
                camVideoFeed.addEventListener('loadeddata', finish, { once: true });
                setTimeout(finish, 1400);
            });
            if (camVideoFeed.videoWidth <= 0 || camVideoFeed.videoHeight <= 0) return null;
            return await cameraService.captureVideoFrame(camVideoFeed, camCanvas, {
                maxSide: 720,
                quality: 0.82
            });
        } catch {
            return null;
        } finally {
            cameraService.stopStream(secondStream);
            if (camVideoFeed) camVideoFeed.srcObject = null;
        }
    }

    // Active BeReal capture session state
    let activeChallenge = pickChallengePrompt();
    let activeTelemetry = null;
    let sessionFromActiveRun = false;
    let sessionIsRoulette = false;

    const countdown = timerService.createCaptureCountdown({
        durationSec: 60,
        onTick: ({ remainingSec, isLate, formatted }) => {
            if (camCountdownEl) {
                camCountdownEl.textContent = isLate ? `ATRASO ${formatted}` : formatted;
                camCountdownEl.style.color = isLate
                    ? '#F59E0B'
                    : remainingSec <= 10
                      ? '#FF453A'
                      : '#FAFAF9';
            }
            if (camTimerPill) {
                camTimerPill.classList.toggle('is-late', isLate);
            }
        },
        onExpire: () => {
            showToast('01:00 esgotado — ainda podes publicar (marcado como Fora de tempo).', 3600, 'light');
        }
    });

    function renderSessionHeader() {
        if (camMissionTitleEl) {
            camMissionTitleEl.textContent = sessionFromActiveRun
                ? 'HORA DO TREXO'
                : 'MOMENTO DO GRUPO';
        }
        if (camMissionTextEl) {
            camMissionTextEl.textContent = activeChallenge.prompt;
        }
        if (camTelemetryPillEl) {
            const hasTelemetry =
                activeTelemetry &&
                (activeTelemetry.distanceKm > 0 ||
                    (activeTelemetry.paceLabel && activeTelemetry.paceLabel !== '--:-- /km'));
            if (hasTelemetry) {
                const kmStr = `${Number(activeTelemetry.distanceKm || 0).toFixed(2)} km`;
                const paceStr = activeTelemetry.paceLabel || '--:-- /km';
                camTelemetryPillEl.textContent = `${kmStr} · ${paceStr}`;
                camTelemetryPillEl.classList.remove('hidden');
            } else {
                camTelemetryPillEl.classList.add('hidden');
            }
        }
    }

    function stopFeed() {
        streamSessionSeq++;
        cameraService.stopStream(cameraStream);
        cameraStream = null;
        if (camVideoFeed) {
            camVideoFeed.srcObject = null;
        }
        isTorchOn = false;
        if (camFlashBtn) camFlashBtn.classList.remove('active');
    }

    function reset() {
        stopFeed();
        countdown.stop();
        isCapturing = false;
        if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        if (camShutterBtn) camShutterBtn.disabled = false;
        if (camTimerPill) camTimerPill.classList.remove('is-late');
    }

    async function startFeed(facingMode = currentFacingMode) {
        if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        stopFeed();
        const mySeq = streamSessionSeq;

        if (!cameraService.isStreamSupported()) {
            showToast('Sem acesso à câmara — podes usar o botão de Galeria.', 3500, 'light');
            return;
        }

        try {
            const stream = await cameraService.openStream({ facingMode });
            if (mySeq !== streamSessionSeq) {
                cameraService.stopStream(stream);
                return;
            }
            cameraStream = stream;
            if (camVideoFeed) {
                camVideoFeed.srcObject = cameraStream;
            }
        } catch (err) {
            if (mySeq !== streamSessionSeq) return;
            console.error('Erro ao aceder à câmara:', err);
            showToast('Câmara indisponível — usa o botão de Galeria em baixo.', 3500, 'light');
        }
    }

    /**
     * Uploads a single IndexedDB queued item to Supabase Storage + posts (+ roulette_spins when applicable).
     */
    async function uploadQueuedItem(item) {
        if (!supabase) throw new Error('Cliente Supabase indisponível.');
        const userId = item.userId || getCurrentUser()?.id;
        if (!userId) throw new Error('Sessão inválida. Inicia sessão novamente.');

        const uploadBlob =
            item.blob instanceof Blob
                ? item.blob
                : item.dataUrl
                  ? await (await fetch(item.dataUrl)).blob()
                  : null;
        if (!uploadBlob) throw new Error('Imagem inválida na fila offline.');

        const fileName = `${userId}/${item.groupCode}_${item.capturedEpoch || Date.now()}.jpg`;

        const { error: uploadError } = await withTimeout(
            supabase.storage
                .from('treximo-photos')
                .upload(fileName, uploadBlob, { contentType: 'image/jpeg', upsert: false }),
            15000,
            'Timeout ao enviar a foto.'
        );
        if (uploadError) throw uploadError;

        const { data: publicUrlData } = supabase.storage
            .from('treximo-photos')
            .getPublicUrl(fileName);
        const publicUrl = publicUrlData.publicUrl;

        // Broadcast on roulette_spins when in roulette/group mode
        if (item.isRoulette) {
            await withTimeout(
                supabase
                    .from('roulette_spins')
                    .upsert(
                        {
                            group_code: item.groupCode,
                            chosen_name: item.authorName,
                            photo_url: publicUrl
                        },
                        { onConflict: 'group_code' }
                    ),
                REQUEST_TIMEOUT_MS,
                'Timeout ao atualizar a roleta.'
            );
        }

        if (typeof onPublishPost === 'function') {
            await onPublishPost({
                photoUrl: publicUrl,
                groupCode: item.groupCode,
                authorName: item.authorName,
                distanceKm: item.distanceKm,
                paceLabel: item.paceLabel,
                challengePrompt: item.challengeShort || item.challengePrompt,
                isLate: Boolean(item.isLate),
                lateBySec: Number(item.lateBySec) || 0,
                capturedAt: item.capturedAt
            });
        }

        return { publicUrl };
    }

    async function syncOfflineQueue({ silent = false } = {}) {
        const countBefore = await offlineQueueService.getCount();
        if (countBefore === 0) {
            updateOfflineSyncBadge(0);
            return { synced: 0, remaining: 0 };
        }
        if (!offlineQueueService.isOnline()) {
            updateOfflineSyncBadge(countBefore, { syncing: false });
            return { synced: 0, remaining: countBefore };
        }

        updateOfflineSyncBadge(countBefore, { syncing: true });
        const result = await offlineQueueService.flush(uploadQueuedItem, {
            onQueueChange: (remaining) => {
                updateOfflineSyncBadge(remaining, { syncing: false });
                onQueueUpdated?.(remaining);
            }
        });

        if (result.synced > 0 && !silent) {
            showToast(
                result.synced === 1
                    ? 'Foto sincronizada com sucesso!'
                    : `${result.synced} fotos sincronizadas!`,
                3000,
                'volt'
            );
        }
        return result;
    }

    offlineQueueService.bindAutoSync(() => {
        syncOfflineQueue({ silent: false });
    });

    /**
     * Offline-first capture pipeline:
     * 1. Persist Blob + telemetry + challenge into IndexedDB immediately.
     * 2. If online, attempt upload now and clear from IndexedDB on success.
     * 3. If offline or network fails, keep persisted and show "Guardado para sincronizar".
     */
    async function enqueueAndProcessCapture({ blob, dataUrl }) {
        const gCode = getActiveGroupCode();
        const uName = getActiveUserName();
        const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
        if (!user?.id) {
            throw new Error('Sessão inválida. Inicia sessão novamente.');
        }

        const timerState = countdown.getState();
        stopFeed();
        countdown.stop();
        incrementPhotosTakenCount();

        if (camLoadingText) camLoadingText.textContent = 'A GUARDAR...';

        const queuedItem = await offlineQueueService.enqueue({
            userId: user.id,
            groupCode: gCode,
            authorName: uName,
            clubName: `Grupo ${gCode}`,
            blob,
            dataUrl,
            challengePrompt: activeChallenge.prompt,
            challengeShort: activeChallenge.shortLabel,
            distanceKm: Number(activeTelemetry?.distanceKm || 0),
            paceLabel: activeTelemetry?.paceLabel || '',
            isLate: Boolean(timerState.isLate),
            lateBySec: Number(timerState.lateBySec) || 0,
            isRoulette: Boolean(sessionIsRoulette),
            fromActiveRun: Boolean(sessionFromActiveRun),
            capturedAt: new Date().toISOString(),
            capturedEpoch: Date.now()
        });

        const pendingCount = await offlineQueueService.getCount();
        updateOfflineSyncBadge(pendingCount, { syncing: offlineQueueService.isOnline() });
        onQueueUpdated?.(pendingCount);

        // If offline right now, don't hang waiting on network — return smoothly!
        if (!offlineQueueService.isOnline()) {
            if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
            updateOfflineSyncBadge(pendingCount, { syncing: false });
            showToast('Sem rede — guardado para sincronizar automaticamente.', 3600, 'light');
            onQueuedOffline?.(queuedItem, { fromActiveRun: sessionFromActiveRun });
            return;
        }

        if (camLoadingText) camLoadingText.textContent = 'A ENVIAR...';

        try {
            const { publicUrl } = await uploadQueuedItem(queuedItem);
            await offlineQueueService.remove(queuedItem.id);
            const remaining = await offlineQueueService.getCount();
            updateOfflineSyncBadge(remaining, { syncing: false });
            onQueueUpdated?.(remaining);

            onUploadSuccess?.({
                publicUrl,
                fromActiveRun: sessionFromActiveRun,
                challenge: activeChallenge,
                telemetry: activeTelemetry,
                isLate: queuedItem.isLate,
                lateBySec: queuedItem.lateBySec
            });
        } catch (err) {
            // Keep safely in IndexedDB for automatic retry when connection stabilizes
            console.warn('Upload falhou, mantido na fila IndexedDB:', err);
            await offlineQueueService.update(queuedItem.id, {
                attempts: 1,
                lastError: err?.message || 'Erro de rede'
            });
            if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
            const remaining = await offlineQueueService.getCount();
            updateOfflineSyncBadge(remaining, { syncing: false });
            showToast('Guardado para sincronizar assim que a ligação voltar.', 3800, 'light');
            onQueuedOffline?.(queuedItem, { fromActiveRun: sessionFromActiveRun });
        }
    }

    function open({ challenge = null, telemetry = null, fromActiveRun = false, isRoulette = false } = {}) {
        const custom = typeof getCustomMission === 'function' ? getCustomMission() : '';
        activeChallenge = challenge || pickChallengePrompt({ customPrompt: custom });
        activeTelemetry = telemetry || null;
        sessionFromActiveRun = Boolean(fromActiveRun);
        sessionIsRoulette = Boolean(isRoulette);

        renderSessionHeader();
        startFeed(currentFacingMode);
        countdown.start(60);
    }

    if (camShuffleMissionBtn) {
        camShuffleMissionBtn.addEventListener('click', () => {
            activeChallenge = pickChallengePrompt();
            renderSessionHeader();
        });
    }

    if (camFlipBtn) {
        camFlipBtn.addEventListener('click', () => {
            if (isCapturing) return;
            currentFacingMode = currentFacingMode === 'environment' ? 'user' : 'environment';
            startFeed(currentFacingMode);
        });
    }

    if (camFlashBtn) {
        camFlashBtn.addEventListener('click', async () => {
            try {
                isTorchOn = await cameraService.setTorch(cameraStream, !isTorchOn);
                camFlashBtn.classList.toggle('active', isTorchOn);
            } catch (err) {
                isTorchOn = false;
                camFlashBtn.classList.remove('active');
                showToast(err?.message || 'Não foi possível ativar o flash.', 2500, 'light');
            }
        });
    }

    if (camGalleryBtn && camGalleryInput) {
        camGalleryBtn.addEventListener('click', async () => {
            if (isCapturing) return;

            if (cameraService.isNativeCameraAvailable()) {
                isCapturing = true;
                if (camShutterBtn) camShutterBtn.disabled = true;
                if (camLoadingOverlay) camLoadingOverlay.classList.remove('hidden');
                try {
                    const { blob, dataUrl } = await cameraService.captureNativePhoto({
                        source: 'gallery',
                        facingMode: currentFacingMode
                    });
                    await enqueueAndProcessCapture({ blob, dataUrl });
                } catch (err) {
                    if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
                    const msg = String(err?.message || '');
                    if (!msg.toLowerCase().includes('cancel')) {
                        showToast(`Erro ao carregar foto: ${msg || 'tenta novamente.'}`, 3500, 'error');
                    }
                } finally {
                    isCapturing = false;
                    if (camShutterBtn) camShutterBtn.disabled = false;
                }
                return;
            }

            camGalleryInput.value = '';
            camGalleryInput.click();
        });

        camGalleryInput.addEventListener('change', async () => {
            const file = camGalleryInput.files?.[0];
            if (!file || isCapturing) return;

            isCapturing = true;
            if (camShutterBtn) camShutterBtn.disabled = true;
            if (camLoadingOverlay) camLoadingOverlay.classList.remove('hidden');

            try {
                const { blob, dataUrl } = await cameraService.compressFile(file);
                await enqueueAndProcessCapture({ blob, dataUrl });
            } catch (err) {
                console.error('Erro no upload da galeria:', err);
                if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
                showToast(`Erro ao carregar foto: ${err.message}`, 3500, 'error');
            } finally {
                isCapturing = false;
                if (camShutterBtn) camShutterBtn.disabled = false;
            }
        });
    }

    if (camCloseBtn) {
        camCloseBtn.addEventListener('click', () => {
            if (isCapturing) return;
            onClose?.({ fromActiveRun: sessionFromActiveRun });
        });
    }

    if (camShutterBtn) {
        camShutterBtn.addEventListener('click', () => {
            if (isCapturing) return;
            isCapturing = true;
            camShutterBtn.disabled = true;
            notificationService.impact('medium');

            if (camFlashOverlay) {
                camFlashOverlay.classList.remove('hidden');
                camFlashOverlay.classList.add('active');
            }

            setTimeout(async () => {
                if (camFlashOverlay) {
                    camFlashOverlay.classList.remove('active');
                    setTimeout(() => camFlashOverlay.classList.add('hidden'), 100);
                }

                if (camLoadingOverlay) camLoadingOverlay.classList.remove('hidden');

                try {
                    const hasLiveFrame =
                        camVideoFeed && camVideoFeed.videoWidth > 0 && camVideoFeed.videoHeight > 0;
                    let captured =
                        !hasLiveFrame && cameraService.isNativeCameraAvailable()
                            ? await cameraService.captureNativePhoto({
                                  source: 'camera',
                                  facingMode: currentFacingMode
                              })
                            : await cameraService.captureVideoFrame(camVideoFeed, camCanvas);

                    if (isDualMode && hasLiveFrame) {
                        if (camLoadingText) camLoadingText.textContent = 'SEGUNDA CÂMARA...';
                        const oppositeFacing = currentFacingMode === 'environment' ? 'user' : 'environment';
                        stopFeed();
                        const secondary = await captureSecondaryFrame(oppositeFacing);
                        if (secondary?.dataUrl) {
                            captured = await cameraService.composeDualFrame(
                                captured.dataUrl,
                                secondary.dataUrl,
                                { mirrorSecondary: oppositeFacing === 'user' }
                            );
                        }
                    }

                    await enqueueAndProcessCapture(captured);
                } catch (err) {
                    console.error('Erro na captura da câmara:', err);
                    if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
                    const msg = String(err?.message || '');
                    if (!msg.toLowerCase().includes('cancel')) {
                        showToast(`Erro ao processar foto: ${msg}`, 4000, 'error');
                    }
                } finally {
                    isCapturing = false;
                    camShutterBtn.disabled = false;
                }
            }, 100);
        });
    }

    return {
        open,
        reset,
        syncOfflineQueue,
        hideLoading: () => {
            if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        }
    };
}
