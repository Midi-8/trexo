// Camera & Roulette Photo Capture Controller (Supabase + Demo fallback)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';

function createFallbackPhotoDataUrl(groupCode, userName) {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, 1080, 1920);
    grad.addColorStop(0, '#141a08');
    grad.addColorStop(0.5, '#0d0d0d');
    grad.addColorStop(1, '#1a2406');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1920);

    ctx.fillStyle = '#CAFF33';
    ctx.font = '900 120px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('tréximo', 540, 860);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 44px Inter, sans-serif';
    ctx.fillText(`FOTO DE GRUPO • ${groupCode}`, 540, 960);

    ctx.fillStyle = '#888888';
    ctx.font = '600 34px Inter, sans-serif';
    ctx.fillText(`Capturada por ${userName} (Modo Demo)`, 540, 1040);

    return canvas.toDataURL('image/jpeg', 0.85);
}

export function createCameraController({
    supabase,
    isDemoMode,
    getActiveGroupCode,
    getActiveUserName,
    onClose,
    onUploadSuccess
}) {
    const camVideoFeed = document.getElementById('camVideoFeed');
    const camCanvas = document.getElementById('camCanvas');
    const camCountdownEl = document.getElementById('camCountdown');
    const camShutterBtn = document.getElementById('camShutterBtn');
    const camFlashBtn = document.getElementById('camFlashBtn');
    const camFlipBtn = document.getElementById('camFlipBtn');
    const camCloseBtn = document.getElementById('camCloseBtn');
    const camFlashOverlay = document.getElementById('camFlashOverlay');
    const camLoadingOverlay = document.getElementById('camLoadingOverlay');

    let timerInterval = null;
    let cameraStream = null;
    let currentFacingMode = 'environment';
    let isTorchOn = false;
    let isCapturing = false;

    function stopFeed() {
        if (cameraStream) {
            cameraStream.getTracks().forEach((track) => track.stop());
            cameraStream = null;
        }
        if (camVideoFeed) {
            camVideoFeed.srcObject = null;
        }
        isTorchOn = false;
        if (camFlashBtn) camFlashBtn.classList.remove('active');
    }

    function stopCountdown() {
        if (timerInterval) {
            clearInterval(timerInterval);
            timerInterval = null;
        }
    }

    function reset() {
        stopFeed();
        stopCountdown();
        isCapturing = false;
        if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        if (camShutterBtn) camShutterBtn.disabled = false;
    }

    async function startFeed(facingMode = currentFacingMode) {
        if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        stopFeed();

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showToast('Este browser não suporta acesso à câmara.', 3500, 'error');
            return;
        }

        try {
            cameraStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: facingMode } },
                audio: false
            });
            if (camVideoFeed) {
                camVideoFeed.srcObject = cameraStream;
            }
        } catch (err) {
            console.error('Erro ao aceder à câmara:', err);
            const msg = isDemoMode()
                ? 'Sem câmara disponível — o obturador gera uma foto de demonstração.'
                : 'Permissão de câmara negada ou dispositivo indisponível.';
            showToast(msg, 3500, isDemoMode() ? 'light' : 'error');
        }
    }

    function startCountdown(seconds = 60) {
        stopCountdown();
        let timeLeft = seconds;

        if (camCountdownEl) {
            camCountdownEl.textContent = '01:00';
            camCountdownEl.style.color = '#FFFFFF';
        }

        timerInterval = setInterval(() => {
            timeLeft--;
            if (timeLeft >= 0) {
                if (camCountdownEl) {
                    const s = String(timeLeft).padStart(2, '0');
                    camCountdownEl.textContent = `00:${s}`;
                    if (timeLeft <= 10) camCountdownEl.style.color = '#FF3333';
                }
            } else {
                stopCountdown();
                showToast('Tempo esgotado! Ainda podes tirar a foto.', 3500, 'light');
            }
        }, 1000);
    }

    function open() {
        startFeed(currentFacingMode);
        startCountdown(60);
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
            if (!cameraStream) {
                showToast('Câmara indisponível.', 2000, 'error');
                return;
            }
            const [videoTrack] = cameraStream.getVideoTracks();
            if (!videoTrack || typeof videoTrack.getCapabilities !== 'function') {
                showToast('Flash não suportado neste dispositivo.', 2500, 'light');
                return;
            }
            const capabilities = videoTrack.getCapabilities();
            if (!capabilities.torch) {
                showToast('Flash não suportado nesta câmara.', 2500, 'light');
                return;
            }

            try {
                isTorchOn = !isTorchOn;
                await videoTrack.applyConstraints({ advanced: [{ torch: isTorchOn }] });
                camFlashBtn.classList.toggle('active', isTorchOn);
            } catch {
                isTorchOn = false;
                camFlashBtn.classList.remove('active');
                showToast('Não foi possível ativar o flash.', 2500, 'error');
            }
        });
    }

    if (camCloseBtn) {
        camCloseBtn.addEventListener('click', () => {
            if (isCapturing) return;
            onClose();
        });
    }

    if (camShutterBtn) {
        camShutterBtn.addEventListener('click', () => {
            if (isCapturing) return;
            isCapturing = true;
            camShutterBtn.disabled = true;
            stopCountdown();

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
                    const gCode = getActiveGroupCode();
                    const uName = getActiveUserName();
                    const hasVideoFrame =
                        camVideoFeed && camVideoFeed.videoWidth > 0 && camVideoFeed.videoHeight > 0;

                    // Demo mode works locally with webcam OR generated demo card
                    if (isDemoMode()) {
                        let photoDataUrl;
                        if (hasVideoFrame && camCanvas) {
                            camCanvas.width = camVideoFeed.videoWidth;
                            camCanvas.height = camVideoFeed.videoHeight;
                            camCanvas
                                .getContext('2d')
                                .drawImage(camVideoFeed, 0, 0, camCanvas.width, camCanvas.height);
                            photoDataUrl = camCanvas.toDataURL('image/jpeg', 0.82);
                        } else {
                            photoDataUrl = createFallbackPhotoDataUrl(gCode, uName);
                        }
                        stopFeed();
                        onUploadSuccess(photoDataUrl);
                        return;
                    }

                    if (!camVideoFeed || !camCanvas) {
                        throw new Error('Elementos de câmara indisponíveis.');
                    }
                    if (!hasVideoFrame) {
                        throw new Error('A câmara ainda não está pronta. Verifica as permissões.');
                    }

                    camCanvas.width = camVideoFeed.videoWidth;
                    camCanvas.height = camVideoFeed.videoHeight;
                    const ctx = camCanvas.getContext('2d');
                    ctx.drawImage(camVideoFeed, 0, 0, camCanvas.width, camCanvas.height);

                    const imageBlob = await new Promise((resolve) =>
                        camCanvas.toBlob(resolve, 'image/jpeg', 0.82)
                    );
                    if (!imageBlob) {
                        throw new Error('Falha ao comprimir a imagem.');
                    }

                    stopFeed();

                    const fileName = `${gCode}_${Date.now()}.jpg`;

                    const { error: uploadError } = await withTimeout(
                        supabase.storage
                            .from('treximo-photos')
                            .upload(fileName, imageBlob, { contentType: 'image/jpeg', upsert: true }),
                        15000,
                        'Timeout ao enviar a foto.'
                    );
                    if (uploadError) throw uploadError;

                    const { data: publicUrlData } = supabase.storage
                        .from('treximo-photos')
                        .getPublicUrl(fileName);
                    const publicUrl = publicUrlData.publicUrl;

                    const { error: dbError } = await withTimeout(
                        supabase
                            .from('roulette_spins')
                            .upsert(
                                { group_code: gCode, chosen_name: uName, photo_url: publicUrl },
                                { onConflict: 'group_code' }
                            ),
                        REQUEST_TIMEOUT_MS,
                        'Timeout ao atualizar a roleta.'
                    );
                    if (dbError) throw dbError;

                    onUploadSuccess(publicUrl);
                } catch (err) {
                    console.error('Erro na captura/upload da câmara:', err);
                    if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
                    showToast(`Erro ao processar foto: ${err.message}`, 4000, 'error');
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
        hideLoading: () => {
            if (camLoadingOverlay) camLoadingOverlay.classList.add('hidden');
        }
    };
}
