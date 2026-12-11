// Camera & Roulette Photo Capture Controller (Dynamic Missions + Gallery Upload + Demo)

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';
import { incrementPhotosTakenCount } from './leaderboard.js';

const MISSION_DECK = [
    'Apanha pelo menos 3 pessoas com os pés no ar.',
    'Selfie de grupo com todos a apontar para o céu.',
    'Todos os ténis do grupo em círculo no chão.',
    'Foto em movimento com o grupo a sprintar.',
    'Mostra o relógio de corrida de 3 atletas lado a lado.',
    'Enquadra a vista mais épica do percurso com o grupo.',
    'Foto de celebração com todos a fazer sinal de vitória.',
    'Retrato do grupo inteiro antes do alongamento final.'
];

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
    ctx.fillText(`Capturada por ${userName}`, 540, 1040);

    return canvas.toDataURL('image/jpeg', 0.85);
}

function fileToCompressedBlob(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Falha ao ler ficheiro.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('Formato de imagem inválido.'));
            img.onload = () => {
                const maxSide = 1440;
                const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
                canvas.toBlob(
                    (blob) => resolve({ blob, dataUrl }),
                    'image/jpeg',
                    0.84
                );
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

export function createCameraController({
    supabase,
    isDemoMode,
    getActiveGroupCode,
    getActiveUserName,
    getCustomMission,
    onClose,
    onUploadSuccess
}) {
    const camVideoFeed = document.getElementById('camVideoFeed');
    const camCanvas = document.getElementById('camCanvas');
    const camCountdownEl = document.getElementById('camCountdown');
    const camMissionTextEl = document.getElementById('camMissionText');
    const camShuffleMissionBtn = document.getElementById('camShuffleMissionBtn');
    const camShutterBtn = document.getElementById('camShutterBtn');
    const camFlashBtn = document.getElementById('camFlashBtn');
    const camFlipBtn = document.getElementById('camFlipBtn');
    const camGalleryBtn = document.getElementById('camGalleryBtn');
    const camGalleryInput = document.getElementById('camGalleryInput');
    const camCloseBtn = document.getElementById('camCloseBtn');
    const camFlashOverlay = document.getElementById('camFlashOverlay');
    const camLoadingOverlay = document.getElementById('camLoadingOverlay');

    let timerInterval = null;
    let cameraStream = null;
    let currentFacingMode = 'environment';
    let isTorchOn = false;
    let isCapturing = false;
    let currentMissionIdx = 0;

    function pickMission({ forceRandom = false } = {}) {
        const custom = !forceRandom && typeof getCustomMission === 'function' ? getCustomMission() : '';
        if (custom) {
            if (camMissionTextEl) camMissionTextEl.textContent = custom;
            return;
        }
        let nextIdx = Math.floor(Math.random() * MISSION_DECK.length);
        if (nextIdx === currentMissionIdx && MISSION_DECK.length > 1) {
            nextIdx = (nextIdx + 1) % MISSION_DECK.length;
        }
        currentMissionIdx = nextIdx;
        if (camMissionTextEl) camMissionTextEl.textContent = MISSION_DECK[currentMissionIdx];
    }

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
            showToast('Sem acesso à câmara — podes usar o botão de Galeria.', 3500, 'light');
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
                ? 'Sem câmara — usa a Galeria ou o obturador para foto demo.'
                : 'Câmara indisponível — usa o botão de Galeria em baixo.';
            showToast(msg, 3500, 'light');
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
                    if (timeLeft <= 10) camCountdownEl.style.color = '#FF453A';
                }
            } else {
                stopCountdown();
                showToast('Tempo esgotado! Ainda podes enviar a foto.', 3500, 'light');
            }
        }, 1000);
    }

    async function uploadAndBroadcast({ blob, dataUrl }) {
        const gCode = getActiveGroupCode();
        const uName = getActiveUserName();

        stopFeed();
        stopCountdown();
        incrementPhotosTakenCount();

        if (isDemoMode()) {
            onUploadSuccess(dataUrl);
            return;
        }

        const fileName = `${gCode}_${Date.now()}.jpg`;

        const { error: uploadError } = await withTimeout(
            supabase.storage
                .from('treximo-photos')
                .upload(fileName, blob, { contentType: 'image/jpeg', upsert: true }),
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
    }

    function open() {
        pickMission({ forceRandom: false });
        startFeed(currentFacingMode);
        startCountdown(60);
    }

    if (camShuffleMissionBtn) {
        camShuffleMissionBtn.addEventListener('click', () => {
            pickMission({ forceRandom: true });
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

    if (camGalleryBtn && camGalleryInput) {
        camGalleryBtn.addEventListener('click', () => {
            if (isCapturing) return;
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
                const { blob, dataUrl } = await fileToCompressedBlob(file);
                if (!blob) throw new Error('Falha ao processar a foto da galeria.');
                await uploadAndBroadcast({ blob, dataUrl });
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

                    const maxSide = 1440;
                    const drawFrameToCanvas = () => {
                        const scale = Math.min(1, maxSide / Math.max(camVideoFeed.videoWidth, camVideoFeed.videoHeight));
                        camCanvas.width = Math.round(camVideoFeed.videoWidth * scale);
                        camCanvas.height = Math.round(camVideoFeed.videoHeight * scale);
                        const ctx = camCanvas.getContext('2d');
                        ctx.imageSmoothingEnabled = true;
                        ctx.imageSmoothingQuality = 'high';
                        ctx.drawImage(camVideoFeed, 0, 0, camCanvas.width, camCanvas.height);
                    };

                    if (isDemoMode()) {
                        let photoDataUrl;
                        if (hasVideoFrame && camCanvas) {
                            drawFrameToCanvas();
                            photoDataUrl = camCanvas.toDataURL('image/jpeg', 0.82);
                        } else {
                            photoDataUrl = createFallbackPhotoDataUrl(gCode, uName);
                        }
                        await uploadAndBroadcast({ blob: null, dataUrl: photoDataUrl });
                        return;
                    }

                    if (!camVideoFeed || !camCanvas || !hasVideoFrame) {
                        throw new Error('Câmara indisponível — usa o botão de Galeria.');
                    }

                    drawFrameToCanvas();

                    const imageBlob = await new Promise((resolve) =>
                        camCanvas.toBlob(resolve, 'image/jpeg', 0.82)
                    );
                    if (!imageBlob) throw new Error('Falha ao comprimir a imagem.');

                    await uploadAndBroadcast({
                        blob: imageBlob,
                        dataUrl: camCanvas.toDataURL('image/jpeg', 0.82)
                    });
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
