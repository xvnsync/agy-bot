'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sortModelIds } = require('./modelSort');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const STORE_FILE = path.join(DATA_DIR, 'providers.json');
const SECRET_FILE = path.join(DATA_DIR, '.provider-secret');
const DEFAULT_MODEL = (process.env.MODEL || 'gemini-3.8-flash-medium').trim();

fs.mkdirSync(DATA_DIR, { recursive: true });

function getEncryptionKey() {
    if (!fs.existsSync(SECRET_FILE)) {
        fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32), { mode: 0o600 });
        try {
            fs.chmodSync(SECRET_FILE, 0o600);
        } catch {}
    }

    const secret = fs.readFileSync(SECRET_FILE);
    if (secret.length !== 32) {
        throw new Error('Kunci enkripsi provider tidak valid. Periksa data/.provider-secret.');
    }
    return secret;
}

function encrypt(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);

    return {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: encrypted.toString('base64')
    };
}

function decrypt(payload) {
    if (!payload?.iv || !payload?.tag || !payload?.data) {
        throw new Error('API key provider tidak dapat dibaca.');
    }

    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        getEncryptionKey(),
        Buffer.from(payload.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));

    return Buffer.concat([
        decipher.update(Buffer.from(payload.data, 'base64')),
        decipher.final()
    ]).toString('utf8');
}

function defaultStore() {
    return {
        version: 1,
        providers: {},
        active: {
            type: 'agy',
            model: DEFAULT_MODEL
        }
    };
}

function readStore() {
    try {
        const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
        return {
            ...defaultStore(),
            ...parsed,
            providers:
                parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {},
            active:
                parsed.active && typeof parsed.active === 'object'
                    ? parsed.active
                    : defaultStore().active
        };
    } catch {
        return defaultStore();
    }
}

function writeStore(store) {
    const tempFile = `${STORE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(store, null, 4), { mode: 0o600 });
    fs.renameSync(tempFile, STORE_FILE);
    try {
        fs.chmodSync(STORE_FILE, 0o600);
    } catch {}
}

function normalizeBaseURL(input) {
    let parsed;
    try {
        parsed = new URL(String(input || '').trim());
    } catch {
        throw new Error('Base URL tidak valid. Contoh: https://example.com/v1');
    }

    const isLocal = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
        throw new Error('Base URL harus menggunakan HTTPS. HTTP hanya diizinkan untuk localhost.');
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('Base URL tidak boleh berisi username, password, query, atau fragment.');
    }

    return parsed.toString().replace(/\/+$/, '');
}

function normalizeApiFormat(value) {
    const format = String(value || 'openai')
        .trim()
        .toLowerCase();
    if (format !== 'openai' && format !== 'anthropic') {
        throw new Error('Format API tidak dikenal. Pilih OpenAI-compatible atau Anthropic.');
    }
    return format;
}

function providerApiFormat(provider) {
    return provider?.apiFormat === 'anthropic' ? 'anthropic' : 'openai';
}

function joinEndpoint(baseURL, suffix) {
    const base = String(baseURL || '').replace(/\/+$/, '');
    const pathSuffix = `/${String(suffix || '').replace(/^\/+/, '')}`;
    if (base.endsWith(pathSuffix)) return base;
    if (pathSuffix === '/models' && base.endsWith('/messages')) {
        return `${base.slice(0, -'/messages'.length)}/models`;
    }
    return `${base}${pathSuffix}`;
}

function messageText(content) {
    if (Array.isArray(content)) {
        return content
            .map((part) => {
                if (typeof part === 'string') return part;
                return part?.text || part?.content || '';
            })
            .join('');
    }
    return String(content || '');
}

function buildAnthropicBody({ model, messages }) {
    const systemParts = [];
    const chatMessages = [];
    for (const message of Array.isArray(messages) ? messages : []) {
        const text = messageText(message?.content).trim();
        if (!text) continue;
        if (message.role === 'system') {
            systemParts.push(text);
            continue;
        }
        if (message.role !== 'user' && message.role !== 'assistant') continue;
        if (!chatMessages.length && message.role === 'assistant') continue;
        const previous = chatMessages[chatMessages.length - 1];
        if (previous && previous.role === message.role) {
            previous.content = `${previous.content}

${text}`;
        } else {
            chatMessages.push({ role: message.role, content: text });
        }
    }
    if (!chatMessages.length) {
        throw new Error('Tidak ada pesan user untuk dikirim ke provider Anthropic.');
    }
    const body = {
        model,
        max_tokens: 8192,
        messages: chatMessages
    };
    if (systemParts.length) body.system = systemParts.join('\n\n');
    return body;
}

function parseAnthropicText(data) {
    if (typeof data?.content === 'string') return data.content;
    if (!Array.isArray(data?.content)) return '';
    return data.content
        .filter((block) => !block?.type || block.type === 'text')
        .map((block) => String(block?.text || ''))
        .join('');
}

function getProvider(providerId) {
    return readStore().providers[String(providerId || '')] || null;
}

function getActive() {
    const store = readStore();
    const active = store.active || defaultStore().active;

    if (active.type === 'custom') {
        const provider = store.providers[active.providerId];
        if (!provider) {
            return {
                type: 'agy',
                model: DEFAULT_MODEL
            };
        }
        let apiKey = null;
        let keyError = null;
        try {
            apiKey = decrypt(provider.apiKey);
        } catch (error) {
            keyError = error.message;
        }

        return {
            type: 'custom',
            providerId: active.providerId,
            providerName: provider.name,
            baseURL: provider.baseURL,
            apiFormat: providerApiFormat(provider),
            apiKey,
            keyError,
            model: active.model
        };
    }

    return {
        type: 'agy',
        model: active.model || DEFAULT_MODEL
    };
}

function getActivePublic() {
    const active = getActive();
    return {
        type: active.type,
        providerId: active.providerId || null,
        providerName: active.providerName || 'Google Antigravity',
        apiFormat: active.apiFormat || null,
        model: active.model
    };
}

function listProviders() {
    const store = readStore();
    return Object.entries(store.providers).map(([id, provider]) => ({
        id,
        name: provider.name,
        baseURL: provider.baseURL,
        apiFormat: providerApiFormat(provider),
        models: Array.isArray(provider.models) ? provider.models : [],
        createdAt: provider.createdAt || null,
        updatedAt: provider.updatedAt || null
    }));
}

function createProvider({ name, baseURL, apiKey, models = [], apiFormat = 'openai' }) {
    const cleanName = String(name || '')
        .trim()
        .slice(0, 60);
    const cleanURL = normalizeBaseURL(baseURL);
    const cleanFormat = normalizeApiFormat(apiFormat);
    const cleanKey = String(apiKey || '').trim();

    if (!cleanName) throw new Error('Nama provider tidak boleh kosong.');
    if (!cleanKey) throw new Error('API Key tidak boleh kosong.');

    const store = readStore();
    const baseId =
        (
            cleanName
                .toLowerCase()
                .normalize('NFKD')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '') || 'provider'
        )
            .slice(0, 24)
            .replace(/-$/g, '') || 'provider';
    let id = baseId;
    let suffix = 2;
    while (store.providers[id]) {
        id = `${baseId}-${suffix}`;
        suffix += 1;
    }

    store.providers[id] = {
        name: cleanName,
        baseURL: cleanURL,
        apiFormat: cleanFormat,
        apiKey: encrypt(cleanKey),
        models: sortModelIds([
            ...new Set(
                models
                    .map(String)
                    .map((value) => value.trim())
                    .filter(Boolean)
            )
        ]),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
    writeStore(store);

    return {
        id,
        name: cleanName,
        baseURL: cleanURL,
        apiFormat: cleanFormat,
        models: store.providers[id].models
    };
}

function updateModels(providerId, models) {
    const store = readStore();
    const provider = store.providers[String(providerId || '')];
    if (!provider) throw new Error('Provider tidak ditemukan.');

    provider.models = sortModelIds([
        ...new Set(
            models
                .map(String)
                .map((value) => value.trim())
                .filter(Boolean)
        )
    ]).slice(0, 500);
    provider.updatedAt = new Date().toISOString();
    writeStore(store);
    return provider.models;
}

function removeProvider(providerId) {
    const store = readStore();
    const id = String(providerId || '');
    if (!store.providers[id]) return false;

    delete store.providers[id];
    if (store.active?.type === 'custom' && store.active.providerId === id) {
        store.active = {
            type: 'agy',
            model: DEFAULT_MODEL
        };
    }
    writeStore(store);
    return true;
}

function resolveModelOwner(modelId) {
    const id = String(modelId || '').trim();
    if (!id) return null;

    const store = readStore();
    for (const [providerId, provider] of Object.entries(store.providers)) {
        if (Array.isArray(provider.models) && provider.models.includes(id)) {
            return { id: providerId, name: provider.name };
        }
    }
    return null;
}

function setActiveCustom(providerId, model) {
    const store = readStore();
    const provider = store.providers[String(providerId || '')];
    const modelId = String(model || '').trim();

    if (!provider) throw new Error('Provider tidak ditemukan.');
    if (!modelId) throw new Error('Model ID tidak boleh kosong.');

    store.active = {
        type: 'custom',
        providerId: String(providerId),
        model: modelId
    };
    writeStore(store);
    return getActivePublic();
}

function setActiveAgy(model) {
    const modelId = String(model || '').trim();
    if (!modelId) throw new Error('Model ID tidak boleh kosong.');

    const store = readStore();
    store.active = {
        type: 'agy',
        model: modelId
    };
    writeStore(store);
    return getActivePublic();
}

async function requestJSON(url, apiKey, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeout || 30000);
    const onAbort = () => controller.abort();

    if (options.signal) {
        if (options.signal.aborted) {
            controller.abort();
        } else {
            options.signal.addEventListener('abort', onAbort, { once: true });
        }
    }

    try {
        const authHeaders =
            options.apiFormat === 'anthropic'
                ? {
                      'x-api-key': apiKey,
                      'anthropic-version': '2023-06-01'
                  }
                : { Authorization: `Bearer ${apiKey}` };
        const response = await fetch(url, {
            method: options.method || 'GET',
            headers: {
                ...authHeaders,
                Accept: 'application/json',
                ...(options.body ? { 'Content-Type': 'application/json' } : {}),
                ...(options.headers || {})
            },
            body: options.body ? JSON.stringify(options.body) : undefined,
            signal: controller.signal
        });
        const raw = await response.text();
        let data;
        try {
            data = raw ? JSON.parse(raw) : {};
        } catch {
            data = { raw };
        }

        if (!response.ok) {
            const detail = data.error?.message || data.message || data.raw || response.statusText;
            const safeDetail = String(detail)
                .split(String(apiKey))
                .join('[disembunyikan]')
                .slice(0, 500);
            throw new Error(`HTTP ${response.status}: ${safeDetail}`);
        }
        return data;
    } catch (error) {
        if (error.name === 'AbortError' && !options.signal?.aborted) {
            throw new Error(
                `Request timeout setelah ${Math.round((options.timeout || 30000) / 1000)} detik.`
            );
        }
        throw error;
    } finally {
        clearTimeout(timeout);
        if (options.signal) {
            options.signal.removeEventListener('abort', onAbort);
        }
    }
}

async function fetchModels(providerId) {
    const provider = getProvider(providerId);
    if (!provider) return { ok: false, error: 'Provider tidak ditemukan.' };

    try {
        const apiKey = decrypt(provider.apiKey);
        const data = await requestJSON(joinEndpoint(provider.baseURL, '/models'), apiKey, {
            apiFormat: providerApiFormat(provider)
        });
        const rows = Array.isArray(data.data)
            ? data.data
            : Array.isArray(data.models)
              ? data.models
              : [];
        const models = [
            ...new Set(
                rows
                    .map((row) => (typeof row === 'string' ? row : row?.id))
                    .filter((value) => typeof value === 'string' && value.trim())
                    .map((value) => value.trim())
            )
        ];

        if (!models.length) {
            return {
                ok: false,
                error: 'Endpoint /models berhasil dipanggil, tetapi tidak mengembalikan daftar model yang dikenali.',
                models: []
            };
        }

        const sorted = updateModels(providerId, models);
        return { ok: true, models: sorted };
    } catch (error) {
        return { ok: false, error: error.message, models: [] };
    }
}

async function testConnection(providerId) {
    const result = await fetchModels(providerId);
    if (!result.ok) return result;
    return {
        ok: true,
        message: `Koneksi berhasil. ${result.models.length} model ditemukan.`,
        models: result.models
    };
}

async function chatCompletion({ selection, messages, signal }) {
    if (!selection || selection.type !== 'custom') {
        return { ok: false, error: 'Provider custom tidak aktif.' };
    }

    try {
        if (!selection.apiKey) {
            return { ok: false, error: selection.keyError || 'API Key provider tidak tersedia.' };
        }

        if (selection.apiFormat === 'anthropic') {
            const data = await requestJSON(
                joinEndpoint(selection.baseURL, '/messages'),
                selection.apiKey,
                {
                    method: 'POST',
                    signal,
                    timeout: 120000,
                    apiFormat: 'anthropic',
                    body: buildAnthropicBody({ model: selection.model, messages })
                }
            );
            const text = parseAnthropicText(data);
            if (!text.trim()) {
                return { ok: false, error: 'Provider Anthropic merespons tanpa konten jawaban.' };
            }
            return { ok: true, text, usage: data.usage || null };
        }

        const data = await requestJSON(
            joinEndpoint(selection.baseURL, '/chat/completions'),
            selection.apiKey,
            {
                method: 'POST',
                signal,
                timeout: 120000,
                body: {
                    model: selection.model,
                    messages,
                    stream: false
                }
            }
        );
        const content = data.choices?.[0]?.message?.content;
        const text = Array.isArray(content)
            ? content.map((part) => part?.text || '').join('')
            : String(content || '');

        if (!text.trim()) {
            return { ok: false, error: 'Provider merespons tanpa konten jawaban.' };
        }
        return { ok: true, text, usage: data.usage || null };
    } catch (error) {
        if (error.name === 'AbortError') {
            return { ok: false, cancelled: true, error: 'Permintaan dibatalkan.' };
        }
        return { ok: false, error: error.message };
    }
}

module.exports = {
    getActive,
    getActivePublic,
    listProviders,
    createProvider,
    updateModels,
    removeProvider,
    setActiveCustom,
    setActiveAgy,
    resolveModelOwner,
    fetchModels,
    testConnection,
    chatCompletion,
    normalizeApiFormat,
    joinEndpoint,
    buildAnthropicBody,
    parseAnthropicText
};
