// Capacitor-ready Camera & Image Compression Service
// Swap stream/capture internals to @capacitor/camera when packaging natively.

export const cameraService = {
    isStreamSupported() {
        return Boolean(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia);
    },

    async openStream({ facingMode = 'environment' } = {}) {
        if (!this.isStreamSupported()) {
            throw new Error('Câmara indisponível neste dispositivo.');
        }
        return navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingMode } },
            audio: false
        });
    },

    stopStream(stream) {
        if (!stream) return;
        stream.getTracks().forEach((track) => track.stop());
    },

    async setTorch(stream, enabled) {
        if (!stream) throw new Error('Câmara indisponível.');
        const [videoTrack] = stream.getVideoTracks();
        if (!videoTrack || typeof videoTrack.getCapabilities !== 'function') {
            throw new Error('Flash não suportado neste dispositivo.');
        }
        const capabilities = videoTrack.getCapabilities();
        if (!capabilities.torch) {
            throw new Error('Flash não suportado nesta câmara.');
        }
        await videoTrack.applyConstraints({ advanced: [{ torch: Boolean(enabled) }] });
        return Boolean(enabled);
    },

    async captureVideoFrame(videoEl, canvasEl, { maxSide = 1440, quality = 0.82 } = {}) {
        const hasVideoFrame = videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0;
        if (!videoEl || !canvasEl || !hasVideoFrame) {
            throw new Error('Câmara indisponível — usa o botão de Galeria.');
        }

        const scale = Math.min(1, maxSide / Math.max(videoEl.videoWidth, videoEl.videoHeight));
        canvasEl.width = Math.round(videoEl.videoWidth * scale);
        canvasEl.height = Math.round(videoEl.videoHeight * scale);
        const ctx = canvasEl.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);

        const dataUrl = canvasEl.toDataURL('image/jpeg', quality);
        const blob = await new Promise((resolve) => canvasEl.toBlob(resolve, 'image/jpeg', quality));
        if (!blob) throw new Error('Falha ao comprimir a imagem.');
        return { blob, dataUrl };
    },

    compressFile(file, { maxSide = 1440, quality = 0.84 } = {}) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Falha ao ler ficheiro.'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Formato de imagem inválido.'));
                img.onload = () => {
                    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(img.width * scale);
                    canvas.height = Math.round(img.height * scale);
                    const ctx = canvas.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

                    const dataUrl = canvas.toDataURL('image/jpeg', quality);
                    canvas.toBlob(
                        (blob) => {
                            if (!blob) {
                                reject(new Error('Falha ao comprimir a imagem.'));
                                return;
                            }
                            resolve({ blob, dataUrl });
                        },
                        'image/jpeg',
                        quality
                    );
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }
};
