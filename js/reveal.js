// Reveal View & 1080x1920 Instagram Story Canvas Generator (with Strava-style GPS Route)

import { showToast } from './ui.js';
import { drawRouteOnCanvas, renderRouteSvg } from './run.js';

function sanitizePhotoUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url) return '';
    if (/^(https?:\/\/|data:image\/[a-z0-9.+-]+;base64,)/i.test(url)) {
        return url.replace(/["'()\\\r\n]/g, '');
    }
    return '';
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function loadImageWithCors(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
    });
}

async function generateStoryBlob({ photoUrl, tagText, distanceText, paceText, routePoints }) {
    if (document.fonts && document.fonts.ready) {
        try {
            await document.fonts.ready;
        } catch {
            // Proceed with fallback fonts
        }
    }

    const width = 1080;
    const height = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Background fallback gradient (MIDI8 Obsidian + subtle top aurora)
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#131A2A');
    bgGrad.addColorStop(0.55, '#0B0F17');
    bgGrad.addColorStop(1, '#070A10');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const auroraGrad = ctx.createRadialGradient(width * 0.22, height * 0.14, 20, width * 0.5, height * 0.16, 640);
    auroraGrad.addColorStop(0, 'rgba(192, 21, 255, 0.22)');
    auroraGrad.addColorStop(0.5, 'rgba(0, 105, 248, 0.16)');
    auroraGrad.addColorStop(1, 'rgba(0, 232, 178, 0)');
    ctx.fillStyle = auroraGrad;
    ctx.fillRect(0, 0, width, height);

    // Draw photo cover-cropped if available
    if (photoUrl) {
        try {
            const img = await loadImageWithCors(photoUrl);
            const scale = Math.max(width / img.width, height / img.height);
            const drawW = img.width * scale;
            const drawH = img.height * scale;
            const dx = (width - drawW) / 2;
            const dy = (height - drawH) / 2;
            ctx.drawImage(img, dx, dy, drawW, drawH);
        } catch (err) {
            console.warn('Não foi possível desenhar imagem remota no canvas (CORS):', err);
        }
    }

    // Bottom dark gradient vignette for legibility
    const vignette = ctx.createLinearGradient(0, height * 0.35, 0, height);
    vignette.addColorStop(0, 'rgba(10, 10, 10, 0.08)');
    vignette.addColorStop(1, 'rgba(10, 10, 10, 0.92)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    // Top italic wordmark "Tréximo" with MIDI8 multicolor fade on "T"
    ctx.font = 'italic 800 66px Inter, sans-serif';
    ctx.textBaseline = 'top';
    const xLogo = 72;
    const yLogo = 108;
    const wT = ctx.measureText('T').width;
    const tGrad = ctx.createLinearGradient(xLogo, yLogo, xLogo + wT + 14, yLogo + 64);
    tGrad.addColorStop(0, '#C015FF');
    tGrad.addColorStop(0.48, '#0069F8');
    tGrad.addColorStop(1, '#00E8B2');
    ctx.fillStyle = tGrad;
    ctx.fillText('T', xLogo, yLogo);
    ctx.fillStyle = '#FAFAF9';
    ctx.fillText('réximo', xLogo + wT - 2, yLogo);

    // Strava-style glowing Volt GPS route trace in the center stage if present
    if (Array.isArray(routePoints) && routePoints.length >= 2) {
        drawRouteOnCanvas(ctx, routePoints, {
            x: 110,
            y: 420,
            width: width - 220,
            height: 820
        });
    }

    // Glass-style Stamp Card
    const cardX = 72;
    const cardY = height - 430;
    const cardW = width - 144;
    const cardH = 300;

    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 32);
    ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    const cardStroke = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
    cardStroke.addColorStop(0, 'rgba(192, 21, 255, 0.55)');
    cardStroke.addColorStop(0.5, 'rgba(0, 105, 248, 0.5)');
    cardStroke.addColorStop(1, 'rgba(0, 232, 178, 0.55)');
    ctx.strokeStyle = cardStroke;
    ctx.stroke();

    // Tag
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 28px Inter, sans-serif';
    ctx.fillText(tagText, cardX + 48, cardY + 46);

    // Distance / Headline
    ctx.fillStyle = '#FAFAF9';
    ctx.font = 'italic 800 116px "Barlow Condensed", Inter, sans-serif';
    ctx.fillText(distanceText, cardX + 48, cardY + 92);

    // Pace
    ctx.fillStyle = '#00E8B2';
    ctx.font = '700 36px Inter, sans-serif';
    ctx.fillText(paceText, cardX + 48, cardY + 226);

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 0.94));
}

export function createRevealController({ onBack }) {
    const revPhotoPlaceholder = document.querySelector('.rev-photo-placeholder');
    const revRouteSvg = document.getElementById('revRouteSvg');
    const revTagEl = document.querySelector('.rev-stamp-row.tag');
    const revDistanceEl = document.querySelector('.rev-stamp-row.distance');
    const revPaceEl = document.querySelector('.rev-stamp-row.pace');
    const revReactionBtns = document.querySelectorAll('.rev-reaction-btn');
    const revShareBtn = document.getElementById('revShareBtn');
    const revBackBtn = document.getElementById('revBackBtn');

    let currentRevealData = {
        photoUrl: '',
        tagText: 'TRÉXIMO',
        distanceText: '',
        paceText: '',
        routePoints: []
    };

    function setData({ photoUrl, tagText, distanceText, paceText, routePoints = [] }) {
        const safePhotoUrl = sanitizePhotoUrl(photoUrl);
        currentRevealData = {
            photoUrl: safePhotoUrl,
            tagText: tagText || 'TRÉXIMO',
            distanceText: distanceText || 'TREINO CONCLUÍDO',
            paceText: paceText || '',
            routePoints: Array.isArray(routePoints) ? routePoints : []
        };

        if (revPhotoPlaceholder) {
            revPhotoPlaceholder.style.backgroundImage = safePhotoUrl
                ? `url("${safePhotoUrl}")`
                : 'radial-gradient(circle at 20% 18%, rgba(192, 21, 255, 0.25) 0%, transparent 45%), radial-gradient(circle at 80% 20%, rgba(0, 232, 178, 0.2) 0%, transparent 45%), linear-gradient(160deg, #131A2A 0%, #0B0F17 80%)';
        }
        if (revRouteSvg) {
            const hasRoute = currentRevealData.routePoints.length >= 2;
            revRouteSvg.classList.toggle('hidden', !hasRoute);
            if (hasRoute) {
                renderRouteSvg(revRouteSvg, currentRevealData.routePoints, {
                    strokeWidth: 4,
                    showDots: true
                });
            }
        }
        if (revTagEl) revTagEl.textContent = currentRevealData.tagText;
        if (revDistanceEl) revDistanceEl.textContent = currentRevealData.distanceText;
        if (revPaceEl) revPaceEl.textContent = currentRevealData.paceText;
    }

    if (revBackBtn) {
        revBackBtn.addEventListener('click', onBack);
    }

    revReactionBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            btn.classList.add('acted');
            setTimeout(() => btn.classList.remove('acted'), 300);

            const plusOne = btn.querySelector('.rev-plus-one');
            if (!plusOne) return;
            plusOne.classList.remove('hidden', 'animate');
            void plusOne.offsetWidth;
            plusOne.classList.add('animate');

            setTimeout(() => {
                plusOne.classList.remove('animate');
                plusOne.classList.add('hidden');
            }, 800);
        });
    });

    if (revShareBtn) {
        revShareBtn.addEventListener('click', async () => {
            const originalLabel = revShareBtn.textContent;
            revShareBtn.disabled = true;
            revShareBtn.textContent = 'A GERAR STORY...';

            try {
                const blob = await generateStoryBlob(currentRevealData);
                if (!blob) throw new Error('Falha ao gerar imagem.');

                const file = new File([blob], 'treximo-story.png', { type: 'image/png' });

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        files: [file],
                        title: 'tréximo',
                        text: currentRevealData.tagText
                    });
                    showToast('Story partilhada.', 2600, 'volt');
                    return;
                }

                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = 'treximo-story.png';
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);

                showToast('Story guardada.', 2800, 'volt');
            } catch (err) {
                if (err?.name === 'AbortError') return;
                console.error('Erro ao gerar story:', err);
                showToast('Não foi possível gerar a Story.', 3000, 'error');
            } finally {
                revShareBtn.disabled = false;
                revShareBtn.textContent = originalLabel;
            }
        });
    }

    return { setData };
}
