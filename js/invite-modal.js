// Visual QR Code Invite Modal + 1080x1920 Story Invite Card Generator

import { buildInviteLink, sanitizeGroupCode } from './groups.js';
import { showToast } from './ui.js';

let qrCodePromise = null;
function loadQRCode() {
    if (!qrCodePromise) {
        qrCodePromise = import('qrcode').then((m) => m.default || m);
    }
    return qrCodePromise;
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

async function generateInviteStoryBlob(groupCode, inviteUrl) {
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

    // MIDI8 Porcelain background
    ctx.fillStyle = '#FAFAF9';
    ctx.fillRect(0, 0, width, height);

    // Subtle MIDI8 Top Tricolor Aurora
    const drawGlow = (cx, cy, r, rgbaStart, rgbaEnd) => {
        const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, r);
        grad.addColorStop(0, rgbaStart);
        grad.addColorStop(1, rgbaEnd);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
    };
    drawGlow(180, 140, 560, 'rgba(168, 24, 255, 0.20)', 'rgba(168, 24, 255, 0)');
    drawGlow(540, 90, 560, 'rgba(20, 94, 255, 0.18)', 'rgba(20, 94, 255, 0)');
    drawGlow(900, 150, 560, 'rgba(0, 214, 143, 0.20)', 'rgba(0, 214, 143, 0)');

    // Centered italic "Trexo" wordmark with MIDI8 gradient on "T"
    ctx.font = 'italic 800 108px Inter, sans-serif';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const wT = ctx.measureText('T').width;
    const wRest = ctx.measureText('rexo').width;
    const totalWordW = wT + wRest - 3;
    const startX = (width - totalWordW) / 2;
    const wordY = 230;

    const tGrad = ctx.createLinearGradient(startX, wordY, startX + wT + 18, wordY + 96);
    tGrad.addColorStop(0, '#A818FF');
    tGrad.addColorStop(0.48, '#145EFF');
    tGrad.addColorStop(1, '#00D68F');
    ctx.fillStyle = tGrad;
    ctx.fillText('T', startX, wordY);
    ctx.fillStyle = '#0B0F17';
    ctx.fillText('rexo', startX + wT - 3, wordY);

    // Subtitle
    ctx.textAlign = 'center';
    ctx.fillStyle = '#525866';
    ctx.font = '600 32px Inter, sans-serif';
    ctx.fillText('Corre com o nosso grupo', width / 2, 370);

    // Centered white QR card
    const cardW = 720;
    const cardH = 840;
    const cardX = (width - cardW) / 2;
    const cardY = 490;

    ctx.save();
    ctx.shadowColor = 'rgba(11, 15, 23, 0.12)';
    ctx.shadowBlur = 48;
    ctx.shadowOffsetY = 20;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.stroke();

    // Render high-res QR offscreen and draw centered inside card
    const QRCode = await loadQRCode();
    const qrCanvas = document.createElement('canvas');
    await QRCode.toCanvas(qrCanvas, inviteUrl, {
        width: 520,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0B0F17', light: '#FFFFFF' }
    });
    const qrX = (width - 520) / 2;
    const qrY = cardY + 72;
    ctx.drawImage(qrCanvas, qrX, qrY, 520, 520);

    // Group code pill inside card
    const pillW = 400;
    const pillH = 92;
    const pillX = (width - pillW) / 2;
    const pillY = qrY + 566;
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 46);
    const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    pillGrad.addColorStop(0, '#A818FF');
    pillGrad.addColorStop(0.55, '#145EFF');
    pillGrad.addColorStop(1, '#00D68F');
    ctx.fillStyle = pillGrad;
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 800 46px "Barlow Condensed", Inter, sans-serif';
    ctx.fillText(`GRUPO ${groupCode}`, width / 2, pillY + pillH / 2 + 2);

    // Footer instruction
    ctx.fillStyle = '#525866';
    ctx.textBaseline = 'top';
    ctx.font = '700 32px Inter, sans-serif';
    ctx.fillText('Aponta a câmara para entrar', width / 2, cardY + cardH + 64);

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 0.95));
}

export function createInviteModalController() {
    const overlay = document.getElementById('inviteModalOverlay');
    const modal = document.getElementById('inviteModal');
    const closeBtn = document.getElementById('inviteModalCloseBtn');
    const groupBadgeEl = document.getElementById('inviteModalGroupBadge');
    const qrCanvas = document.getElementById('inviteQrCanvas');
    const linkPreviewEl = document.getElementById('inviteLinkPreview');
    const copyLinkBtn = document.getElementById('inviteCopyLinkBtn');
    const nativeShareBtn = document.getElementById('inviteNativeShareBtn');
    const storyCardBtn = document.getElementById('inviteStoryCardBtn');

    let currentGroupCode = '';
    let currentInviteUrl = '';

    function close() {
        if (modal) {
            modal.classList.remove('is-open');
            modal.setAttribute('aria-hidden', 'true');
        }
        if (overlay) {
            overlay.classList.remove('is-open');
            overlay.setAttribute('aria-hidden', 'true');
        }
    }

    async function copyInviteLink() {
        if (!currentInviteUrl) return;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
                await navigator.clipboard.writeText(currentInviteUrl);
                showToast('Link copiado.', 2500, 'volt');
                return;
            } catch {
                // Fall back to prompt below
            }
        }
        window.prompt('Copia o link de convite do grupo:', currentInviteUrl);
    }

    async function open(groupCode) {
        const clean = sanitizeGroupCode(groupCode);
        if (!clean || clean === 'NO_GROUP') {
            showToast('Define primeiro o código do teu grupo.', 2500, 'error');
            return;
        }

        currentGroupCode = clean;
        currentInviteUrl = buildInviteLink(clean);

        if (groupBadgeEl) groupBadgeEl.textContent = `GRUPO ${clean}`;
        if (linkPreviewEl) linkPreviewEl.textContent = currentInviteUrl;

        if (qrCanvas) {
            try {
                const QRCode = await loadQRCode();
                await QRCode.toCanvas(qrCanvas, currentInviteUrl, {
                    width: 210,
                    margin: 2,
                    errorCorrectionLevel: 'M',
                    color: { dark: '#0B0F17', light: '#FFFFFF' }
                });
            } catch (err) {
                console.error('Erro ao gerar QR Code:', err);
            }
        }

        if (overlay) {
            overlay.classList.add('is-open');
            overlay.setAttribute('aria-hidden', 'false');
        }
        if (modal) {
            modal.classList.add('is-open');
            modal.setAttribute('aria-hidden', 'false');
        }
    }

    if (closeBtn) closeBtn.addEventListener('click', close);
    if (overlay) overlay.addEventListener('click', close);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && modal.classList.contains('is-open')) {
            close();
        }
    });

    if (copyLinkBtn) {
        copyLinkBtn.addEventListener('click', copyInviteLink);
    }

    if (nativeShareBtn) {
        nativeShareBtn.addEventListener('click', async () => {
            if (!currentInviteUrl) return;
            if (navigator.share) {
                try {
                    await navigator.share({
                        title: `Junta-te ao grupo ${currentGroupCode} no Trexo`,
                        text: `Entra no meu grupo de corrida (${currentGroupCode}) no Trexo!`,
                        url: currentInviteUrl
                    });
                    return;
                } catch (err) {
                    if (err?.name === 'AbortError') return;
                }
            }
            await copyInviteLink();
        });
    }

    if (storyCardBtn) {
        storyCardBtn.addEventListener('click', async () => {
            if (!currentGroupCode || !currentInviteUrl) return;
            const originalLabel = storyCardBtn.textContent;
            storyCardBtn.disabled = true;
            storyCardBtn.textContent = 'A GERAR CARTÃO...';

            try {
                const blob = await generateInviteStoryBlob(currentGroupCode, currentInviteUrl);
                if (!blob) throw new Error('Falha ao gerar cartão.');

                const fileName = `trexo-convite-${currentGroupCode.toLowerCase()}.png`;
                const file = new File([blob], fileName, { type: 'image/png' });

                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        files: [file],
                        title: `Convite Trexo · ${currentGroupCode}`,
                        text: `Aponta a câmara ou abre ${currentInviteUrl}`
                    });
                    showToast('Cartão guardado.', 2500, 'volt');
                    return;
                }

                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);

                showToast('Cartão guardado.', 2500, 'volt');
            } catch (err) {
                if (err?.name === 'AbortError') return;
                console.error('Erro ao gerar cartão de convite:', err);
                showToast('Não foi possível gerar o cartão.', 3000, 'error');
            } finally {
                storyCardBtn.disabled = false;
                storyCardBtn.textContent = originalLabel;
            }
        });
    }

    return { open, close };
}
