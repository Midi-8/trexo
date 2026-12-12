#!/usr/bin/env node
// Gerador oficial de Client Secret JWT (ES256) para Sign in with Apple + Supabase Auth.
// Zero dependências externas (usa apenas node:crypto nativo).
//
// Uso interativo (basta correr e arrastar o ficheiro .p8 para o terminal):
//   npm run apple:secret
//
// Uso direto por argumentos:
//   npm run apple:secret -- --team ABCDE12345 --client pt.midi8.trexo.web --key 1A2B3C4D5E --p8 ~/Downloads/AuthKey_1A2B3C4D5E.p8

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const DEFAULT_SERVICES_ID = 'pt.midi8.trexo.web';
const VALIDITY_DAYS = 180; // Máximo permitido pela Apple (~6 meses = 15 552 000s < 15 777 000s)

function base64UrlEncode(bufOrStr) {
    const buf = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), 'utf8');
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function normalizeDroppedPath(rawPath) {
    let cleaned = String(rawPath || '').trim();
    if (
        (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
        (cleaned.startsWith('"') && cleaned.endsWith('"'))
    ) {
        cleaned = cleaned.slice(1, -1);
    }
    cleaned = cleaned.replace(/\\ /g, ' ');
    if (cleaned.startsWith('~/')) {
        cleaned = path.join(os.homedir(), cleaned.slice(2));
    }
    return path.resolve(cleaned);
}

export function generateAppleClientSecretJwt({ teamId, clientId, keyId, privateKeyPem, days = VALIDITY_DAYS }) {
    const cleanTeam = String(teamId || '').trim();
    const cleanClient = String(clientId || '').trim();
    const cleanKeyId = String(keyId || '').trim();
    const pem = String(privateKeyPem || '').trim();

    if (!/^[A-Z0-9]{10}$/i.test(cleanTeam)) {
        throw new Error(`Team ID inválido ("${cleanTeam}"). Deve ter 10 caracteres alfanuméricos.`);
    }
    if (!cleanClient || !cleanClient.includes('.')) {
        throw new Error(`Services ID / Client ID inválido ("${cleanClient}"). Exemplo: ${DEFAULT_SERVICES_ID}`);
    }
    if (!/^[A-Z0-9]{10}$/i.test(cleanKeyId)) {
        throw new Error(`Key ID inválido ("${cleanKeyId}"). Deve ter 10 caracteres alfanuméricos.`);
    }
    if (!pem.includes('BEGIN PRIVATE KEY')) {
        throw new Error('O ficheiro .p8 não contém um bloco "-----BEGIN PRIVATE KEY-----" válido.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = nowSec + Math.min(days, 180) * 86400;

    const header = {
        alg: 'ES256',
        kid: cleanKeyId.toUpperCase(),
        typ: 'JWT'
    };
    const payload = {
        iss: cleanTeam.toUpperCase(),
        iat: nowSec,
        exp: expSec,
        aud: 'https://appleid.apple.com',
        sub: cleanClient
    };

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    // JWS ES256 exige codificação IEEE P1363 (R || S de 64 bytes), não ASN.1 DER
    const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
        key: pem,
        dsaEncoding: 'ieee-p1363'
    });

    return {
        jwt: `${signingInput}.${base64UrlEncode(signature)}`,
        expiresAt: new Date(expSec * 1000).toISOString().slice(0, 10)
    };
}

function parseCliArgs(argv) {
    const out = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--self-test') out.selfTest = true;
        else if (arg === '--team' && argv[i + 1]) out.teamId = argv[++i];
        else if (arg === '--client' && argv[i + 1]) out.clientId = argv[++i];
        else if (arg === '--key' && argv[i + 1]) out.keyId = argv[++i];
        else if (arg === '--p8' && argv[i + 1]) out.p8Path = argv[++i];
    }
    return out;
}

function runSelfTest() {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
        namedCurve: 'prime256v1'
    });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const { jwt, expiresAt } = generateAppleClientSecretJwt({
        teamId: 'ABCDE12345',
        clientId: DEFAULT_SERVICES_ID,
        keyId: '1A2B3C4D5E',
        privateKeyPem: pem
    });
    const parts = jwt.split('.');
    if (parts.length !== 3) throw new Error('JWT malformado');
    const sigBuf = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (sigBuf.length !== 64) throw new Error(`Tamanho de assinatura ES256 inesperado: ${sigBuf.length}`);
    const verified = crypto.verify(
        'sha256',
        Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        sigBuf
    );
    if (!verified) throw new Error('Falha ao verificar assinatura ES256');
    console.log(`Self-test ES256 OK (expira em ${expiresAt})`);
}

async function main() {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.selfTest) {
        runSelfTest();
        return;
    }

    let { teamId, clientId, keyId, p8Path } = args;

    if (!teamId || !keyId || !p8Path) {
        const rl = readline.createInterface({ input, output });
        console.log('\n=== Trexo · Gerador de Secret Key JWT (Sign in with Apple → Supabase) ===\n');
        try {
            if (!teamId) {
                teamId = (await rl.question('1. Apple Team ID (10 caracteres, topo direito do Apple Developer): ')).trim();
            }
            if (!clientId) {
                const ans = (await rl.question(`2. Services ID [${DEFAULT_SERVICES_ID}]: `)).trim();
                clientId = ans || DEFAULT_SERVICES_ID;
            }
            if (!p8Path) {
                p8Path = (await rl.question('3. Caminho do ficheiro .p8 (podes arrastar o ficheiro do Finder para aqui): ')).trim();
            }
            if (!keyId) {
                const matchFromFilename = path.basename(p8Path).match(/AuthKey_([A-Z0-9]{10})\.p8/i);
                const defaultKid = matchFromFilename ? matchFromFilename[1].toUpperCase() : '';
                const promptKid = defaultKid
                    ? `4. Apple Key ID [${defaultKid}]: `
                    : '4. Apple Key ID (10 caracteres): ';
                const ansKid = (await rl.question(promptKid)).trim();
                keyId = ansKid || defaultKid;
            }
        } finally {
            rl.close();
        }
    } else if (!clientId) {
        clientId = DEFAULT_SERVICES_ID;
    }

    const resolvedP8 = normalizeDroppedPath(p8Path);
    if (!fs.existsSync(resolvedP8)) {
        throw new Error(`Ficheiro .p8 não encontrado em: ${resolvedP8}`);
    }
    const privateKeyPem = fs.readFileSync(resolvedP8, 'utf8');
    const { jwt, expiresAt } = generateAppleClientSecretJwt({
        teamId,
        clientId,
        keyId,
        privateKeyPem
    });

    console.log('\n----------------------------------------------------------------------');
    console.log('Cola estes 2 valores em Supabase → Authentication → Providers → Apple:');
    console.log('----------------------------------------------------------------------');
    console.log(`\nClient IDs:\n${clientId}\n`);
    console.log(`Secret Key (for OAuth) [válida até ${expiresAt}]:\n${jwt}\n`);
    console.log('----------------------------------------------------------------------\n');
}

main().catch((err) => {
    console.error(`\nErro: ${err.message}\n`);
    process.exit(1);
});
