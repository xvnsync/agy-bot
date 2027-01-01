const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');
require('dotenv').config();
const { Telegraf, RichMessage } = require('@icanseeuanywhere/telekaf');
const { RichHTMLBuilder: RichHTML } = RichMessage;
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const agy = require('./lib/agy');
const accounts = require('./lib/accounts');
const users = require('./lib/users');
const providers = require('./lib/providers');
const personaLib = require('./lib/persona');
const logger = require('./lib/logger');
const TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const ALLOWED = (process.env.ALLOWED_USERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const WORKSPACE_ROOT = path.resolve(process.env.WORKSPACE_DIR || './workspace');
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const DEFAULT_MODEL = (process.env.MODEL || 'gemini-3.8-flash-medium').trim();
const DEFAULT_MODE = (process.env.MODE || 'auto').trim();
const DEFAULT_EFFORT = (process.env.EFFORT || 'medium').trim();
const BOT_NAME = (process.env.BOT_NAME || 'AI VELZYY').trim();
const CHAT_WATERMARK = (process.env.WATERMARK || process.env.CHAT_WATERMARK || '').trim();
const OWNER_ID = (process.env.OWNER_ID || ALLOWED[0] || '').trim();
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
function syncPublicToEnv(val) {
    try {
        const envPath = path.resolve(__dirname, '.env');
        if (fs.existsSync(envPath)) {
            let content = fs.readFileSync(envPath, 'utf8');
            if (/^PUBLIC\s*=/m.test(content)) {
                content = content.replace(/^PUBLIC\s*=.*$/m, `PUBLIC=${val}`);
            } else {
                content += `
PUBLIC=${val}
`;
            }
            fs.writeFileSync(envPath, content);
            process.env.PUBLIC = val;
        }
    } catch (err) {
        logger.warn('[syncPublicToEnv] Error syncing to .env:', err.message);
    }
}
function loadBotSettings() {
    const envVal = (process.env.PUBLIC || '').trim().toLowerCase();
    let isPub = true;
    if (envVal) {
        isPub = envVal === 'yes' || envVal === 'true' || envVal === '1' || envVal === 'on';
    } else {
        try {
            if (fs.existsSync(SETTINGS_FILE)) {
                const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
                if (typeof data.isPublic === 'boolean') isPub = data.isPublic;
            }
        } catch {}
    }
    return {
        isPublic: isPub
    };
}
let botSettings = loadBotSettings();
function getIsPublic() {
    return !!botSettings.isPublic;
}
function setIsPublic(val) {
    botSettings.isPublic = !!val;
    try {
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(botSettings, null, 2));
    } catch (err) {
        logger.warn('[setIsPublic] Error saving settings.json:', err.message);
    }
    syncPublicToEnv(botSettings.isPublic ? 'yes' : 'no');
}
if (!TOKEN) {
    logger.error(
        'TELEGRAM_BOT_TOKEN belum diisi. Copy dari @BotFather ke .env (lihat .env.example).'
    );
    process.exit(1);
}
if (!OWNER_ID) {
    logger.error(
        'OWNER_ID belum diisi. Isi dengan Telegram numeric user ID pemilik bot di file .env.'
    );
    process.exit(1);
}
fs.mkdirSync(WORKSPACE_ROOT, {
    recursive: true
});
fs.mkdirSync(DATA_DIR, {
    recursive: true
});
users.migrateOwnerIfPresent(OWNER_ID);
const PERSONA_PRESETS = personaLib.PERSONA_PRESETS;
const sessions = {};
function getContext(idOrCtx) {
    const uid =
        typeof idOrCtx === 'object' && idOrCtx !== null
            ? String(idOrCtx.from?.id || idOrCtx.chat?.id || 'default')
            : String(idOrCtx || 'default');
    return users.getUserContext(uid);
}
function getSession(chatId) {
    const k = String(chatId);
    const uctx = getContext(k);
    if (!sessions[k]) {
        sessions[k] = users.getUserSession(uctx, {
            model: DEFAULT_MODEL,
            mode: DEFAULT_MODE,
            effort: DEFAULT_EFFORT
        });
    }
    if (!sessions[k].history) sessions[k].history = [];
    sessions[k].model = providers.getActivePublic().model || DEFAULT_MODEL;
    if (!sessions[k].mode) sessions[k].mode = DEFAULT_MODE;
    if (!sessions[k].effort) sessions[k].effort = DEFAULT_EFFORT;
    if (sessions[k].persona === undefined) sessions[k].persona = null;
    if (sessions[k].history.length > 80) sessions[k].history = sessions[k].history.slice(-80);
    return sessions[k];
}
function persist() {
    for (const k of Object.keys(sessions)) {
        users.saveUserSession(getContext(k), sessions[k]);
    }
}
const pendingLogins = new Map();
const activeProcesses = new Map();
const chatSteps = new Map();
const providerDrafts = new Map();
const busy = new Set();
function userIdOf(ctxOrId) {
    return typeof ctxOrId === 'object' && ctxOrId !== null
        ? String(ctxOrId.from?.id || ctxOrId.chat?.id || '')
        : String(ctxOrId || '');
}
function isOwner(ctxOrId) {
    const uid = userIdOf(ctxOrId);
    if (!uid) return false;
    return uid === OWNER_ID;
}
function isPrivileged(ctxOrId) {
    const uid = userIdOf(ctxOrId);
    if (!uid) return false;
    return uid === OWNER_ID || ALLOWED.includes(uid);
}
function canPrompt(ctxOrId) {
    return isPrivileged(ctxOrId) || getIsPublic();
}
function isAllowed(ctx) {
    return canPrompt(ctx);
}
function deny(ctx) {
    const uid = esc(ctx.from?.id || ctx.chat?.id || 'unknown');
    return replyRichPanel(
        ctx,
        richPanel({
            title: '⛔ Akses Dibatasi',
            intro: 'Bot ini sedang dalam mode <b>Private</b>. Hanya owner dan pengguna yang diizinkan yang dapat menggunakannya.',
            rows: [
                ['Mode Akses', '🔴 <b>Private</b>'],
                ['User ID Kamu', `<code>${uid}</code>`]
            ],
            body: 'Hubungi pemilik bot jika ingin meminta akses izin.'
        })
    );
}
function denyPromptOnly(ctx) {
    const uid = esc(ctx.from?.id || ctx.chat?.id || 'unknown');
    return replyRichPanel(
        ctx,
        richPanel({
            title: '💬 Mode Prompt Saja',
            intro: 'Bot sedang dalam mode <b>Public</b>. Kamu hanya bisa nge-prompt atau bertanya langsung ke AI, tanpa command dan tanpa tombol menu.',
            rows: [
                ['Mode Akses', '🟢 <b>Public</b> (prompt saja)'],
                ['User ID Kamu', `<code>${uid}</code>`]
            ],
            body: 'Kirim pertanyaanmu langsung sebagai pesan teks, AI akan menjawabnya.'
        })
    );
}
function wsDir(chatId) {
    return getContext(chatId).workspaceDir;
}
function esc(t) {
    return String(t ?? '');
}
function chunkText(s, n = 3800) {
    const out = [];
    for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
    return out.length ? out : [''];
}
function chunkRichText(s, n = 30000) {
    const text = String(s ?? '');
    if (text.length <= n) return [text];
    const out = [];
    let rest = text;
    while (rest.length > n) {
        let cut = rest.lastIndexOf('\n\n', n);
        if (cut < n * 0.5) cut = rest.lastIndexOf('\n', n);
        if (cut < n * 0.5) cut = n;
        out.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
    }
    if (rest) out.push(rest);
    return out.length ? out : [''];
}
const MODELS_PAGE_SIZE = 20;
function paginateList(list, page, pageSize = MODELS_PAGE_SIZE) {
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
    const start = (safePage - 1) * pageSize;
    return {
        items: list.slice(start, start + pageSize),
        page: safePage,
        totalPages,
        total: list.length
    };
}
function paginationRow(buildCallbackData, page, totalPages) {
    const row = [];
    if (page > 1)
        row.push({
            ...callbackButton('◀ Sebelumnya', buildCallbackData(page - 1)),
            style: 'primary'
        });
    if (page < totalPages)
        row.push({
            ...callbackButton('Selanjutnya ▶', buildCallbackData(page + 1)),
            style: 'primary'
        });
    return row;
}
function gridRows(buttons, perRow = 2) {
    const rows = [];
    for (let i = 0; i < buttons.length; i += perRow) {
        rows.push(buttons.slice(i, i + perRow));
    }
    return rows;
}
function humanSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
}
function listFiles(dir) {
    try {
        return fs
            .readdirSync(dir, {
                withFileTypes: true
            })
            .map((d) => {
                const p = path.join(dir, d.name);
                try {
                    const st = fs.statSync(p);
                    return {
                        name: d.name,
                        isDir: d.isDirectory(),
                        size: st.size,
                        mtime: st.mtimeMs,
                        path: p
                    };
                } catch {
                    return {
                        name: d.name,
                        isDir: d.isDirectory(),
                        size: 0,
                        mtime: 0,
                        path: p
                    };
                }
            })
            .sort((a, b) => b.mtime - a.mtime);
    } catch {
        return [];
    }
}
function findNewFiles(dir, sinceMs) {
    return listFiles(dir)
        .filter((f) => !f.isDir && f.mtime >= sinceMs)
        .slice(0, 10);
}
function richOptions(extra = {}) {
    const options = {
        ...extra
    };
    delete options.parse_mode;
    delete options.entities;
    delete options.replace;
    delete options.replaceable;
    delete options.aiMeta;
    delete options.noFooter;
    delete options.noMenuButton;
    return options;
}
const lastPanelMessage = new Map();
function trackPanelMessage(ctx, message, replaceable) {
    if (!ctx?.chat?.id || !message?.message_id) return message;
    lastPanelMessage.set(String(ctx.chat.id), {
        messageId: message.message_id,
        replaceable: !!replaceable
    });
    return message;
}
async function deletePreviousPanel(ctx, exceptMessageId) {
    const chatId = String(ctx?.chat?.id || '');
    const previous = lastPanelMessage.get(chatId);
    const callbackMessageId = ctx?.callbackQuery?.message?.message_id;
    const targets = new Set();
    if (previous?.replaceable) targets.add(previous.messageId);
    if (callbackMessageId) targets.add(callbackMessageId);
    targets.delete(exceptMessageId);
    for (const messageId of targets) {
        try {
            await ctx.telegram.deleteMessage(ctx.chat.id, messageId);
        } catch {}
    }
    if (previous && targets.has(previous.messageId)) {
        lastPanelMessage.delete(chatId);
    }
}
function isReplaceablePanel(text, extra = {}) {
    if (typeof extra.replaceable === 'boolean') return extra.replaceable;
    return !!extra.reply_markup || String(text ?? '').length <= 1200;
}
async function sendRichPanel(ctx, payload, extra = {}) {
    if (extra.replace !== false) {
        await deletePreviousPanel(ctx);
    }
    const message = await ctx.sendRichMessage(payload, richOptions(extra));
    return trackPanelMessage(
        ctx,
        message,
        isReplaceablePanel('', {
            ...extra,
            replaceable: extra.replaceable ?? true
        })
    );
}
function modelIdOnly(model) {
    const value = String(model ?? '').trim();
    const slashAt = value.indexOf('/');
    return slashAt > 0 ? value.slice(slashAt + 1) : value;
}
function richPanel({ title, intro, rows, items, body, pre, buttons, footerText }) {
    const builder = new RichHTML();
    if (title) builder.heading(2, title);
    builder.divider();
    if (intro) builder.paragraph(intro);
    if (rows?.length) {
        builder.table([['Information', 'Detail'], ...rows], {
            bordered: true,
            striped: true,
            hasHeader: true
        });
    }
    if (items?.length) builder.ul(...items);
    if (body) builder.paragraph(body);
    if (pre) builder.pre(pre);
    for (const row of buttons || []) {
        builder.buttonRow(
            row.map((button) => {
                const richButton = { text: button.text };
                if (button.callbackData || button.callback_data)
                    richButton.callbackData = button.callbackData || button.callback_data;
                else if (button.url) richButton.url = button.url;
                else richButton.disabled = true;
                if (button.style) richButton.style = button.style;
                return richButton;
            })
        );
    }
    const footer =
        footerText === undefined ? CHAT_WATERMARK || 'XvnSynC - t.me/luyatiem' : footerText;
    if (footer) builder.footer(escHtml(footer));
    return builder;
}
async function replyRichPanel(ctx, panel, extra = {}) {
    try {
        return await sendRichPanel(ctx, panel.build(), extra);
    } catch (error) {
        logger.warn('[telegram] Rich panel gagal, memakai pesan biasa:', error.message);
        return safeReply(ctx, 'Panel tidak dapat ditampilkan. Coba lagi.', {
            ...extra,
            replace: false
        });
    }
}
async function editRichPanel(ctx, msgId, panel, extra = {}) {
    try {
        const panelOptions = richOptions(extra);
        delete panelOptions.reply_parameters;
        const edited = await ctx.telegram.editMessageText(
            ctx.chat.id,
            msgId,
            undefined,
            undefined,
            {
                ...panelOptions,
                rich_message: panel.build()
            }
        );
        trackPanelMessage(ctx, { message_id: msgId }, isReplaceablePanel('', extra));
        return edited;
    } catch (error) {
        if (error.message?.includes('message is not modified')) return;
        try {
            await ctx.telegram.deleteMessage(ctx.chat.id, msgId);
        } catch {}
        return replyRichPanel(ctx, panel, { ...extra, replace: false });
    }
}
function noticePanel(title, body, buttons) {
    const waiting = /^[⏳💭]/.test(String(title ?? ''));
    const finalButtons =
        buttons ??
        (waiting
            ? undefined
            : [[{ text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }]]);
    return richPanel({
        title: escHtml(title),
        body: body ? escHtml(body) : undefined,
        buttons: finalButtons
    });
}
function appendPanelFooter(builder) {
    builder.footer(escHtml(CHAT_WATERMARK || 'XvnSynC - t.me/luyatiem'));
    return builder;
}
function toRichButtons(row) {
    return row.map((button) => ({
        text: button.text,
        callbackData: button.callbackData || button.callback_data,
        url: button.url,
        style: button.style
    }));
}
function cancelRow(callbackData = 'cancel_step') {
    return [{ text: '✖ Batal', callbackData, style: 'danger' }];
}
function parseModelIds(text) {
    const tokens = String(text ?? '')
        .split(/[\n,;]+/)
        .flatMap((part) =>
            part
                .replace(/^\s*(?:[-•*]\s*)?\d+[.)]\s*/, '')
                .trim()
                .split(/\s+/)
        )
        .map((token) => token.replace(/^[`'\"([{]+|[`'\")\]},]+$/g, '').trim())
        .filter(Boolean)
        .filter((token) => !/^\d+[.)]?$/.test(token));
    const unique = [...new Set(tokens)];
    if (unique.length > 3) {
        return unique.filter((token) => /[-_\/.:]/.test(token) || /\d/.test(token));
    }
    return unique;
}

function callbackButton(text, callbackData) {
    return { text, callback_data: callbackData };
}
function providerFormatLabel(apiFormat) {
    return apiFormat === 'anthropic' ? 'Anthropic' : 'OpenAI Compatible';
}
function providerStepRows(step, draft = {}) {
    const rows = [['Langkah', `<code>${step}/5</code>`]];
    if (draft.apiFormat) rows.push(['Format API', providerFormatLabel(draft.apiFormat)]);
    if (draft.name) rows.push(['Nama Provider', `<b>${escHtml(draft.name)}</b>`]);
    if (draft.baseURL) rows.push(['Base URL', `<code>${escHtml(draft.baseURL)}</code>`]);
    if (draft.providerId) rows.push(['API Key', '✅ Tersimpan (tersembunyi)']);
    return rows;
}
function providerStepPanel({ step, title, intro, draft, items, body, pre, buttons, deferCancel }) {
    return richPanel({
        title,
        intro,
        rows: providerStepRows(step, draft),
        items,
        body,
        pre,
        buttons: deferCancel ? buttons || [] : [...(buttons || []), cancelRow('provider:cancel_add')],
        footerText: deferCancel ? '' : undefined
    });
}
function saveBulkModels(providerId, modelIds) {
    const item = providers.listProviders().find((entry) => entry.id === providerId);
    if (!item) throw new Error('Provider tidak ditemukan.');
    const merged = [...new Set([...item.models, ...modelIds])];
    const saved = providers.updateModels(providerId, merged);
    return { item, saved, added: modelIds.filter((id) => !item.models.includes(id)).length };
}
function bulkModelsPanel(providerId) {
    const item = providers.listProviders().find((entry) => entry.id === providerId);
    return richPanel({
        title: '➕ Tambah Model (Bulk)',
        intro: 'Kirim daftar Model ID sekaligus — satu baris satu model, boleh pakai penomoran, koma, atau spasi.',
        rows: [
            ['Provider', `<b>${escHtml(item?.name || providerId)}</b>`],
            ['Format API', providerFormatLabel(item?.apiFormat)],
            ['Model Tersimpan', `<code>${item?.models.length || 0} model</code>`]
        ],
        body: 'Contoh format yang diterima:',
        pre: `1. model-pertama
2. model-kedua
3. model-ketiga`,
        buttons: [cancelRow('cancel_step')]
    });
}
async function startBulkModels(ctx, providerId) {
    const item = providers.listProviders().find((entry) => entry.id === providerId);
    if (!item) return safeReply(ctx, '⚠️ Provider tidak ditemukan.');
    providerDrafts.set(String(ctx.chat.id), { providerId });
    chatSteps.set(String(ctx.chat.id), 'awaiting_provider_models');
    return replyRichPanel(ctx, bulkModelsPanel(providerId));
}
async function startProviderAdd(ctx) {
    providerDrafts.set(String(ctx.chat.id), {});
    chatSteps.set(String(ctx.chat.id), 'provider_format');
    return replyRichPanel(
        ctx,
        providerStepPanel({
            step: 1,
            title: '➕ Add AI Provider',
            intro: 'Pilih format API provider-nya dulu.',
            draft: {},
            items: [
                '<b>OpenAI Compatible</b> — Base URL biasanya berakhiran <code>/v1</code>, contoh <code>https://api.example.com/v1</code>',
                '<b>Anthropic</b> — Base URL format Anthropic, contoh <code>https://api.example.com/anthropic</code>'
            ],
            buttons: [
                [
                    {
                        text: '🔌 OpenAI Compatible',
                        callbackData: 'provider:format:openai',
                        style: 'primary'
                    }
                ],
                [
                    {
                        text: '🧠 Anthropic',
                        callbackData: 'provider:format:anthropic',
                        style: 'success'
                    }
                ]
            ]
        })
    );
}
async function continueProviderAdd(ctx, apiFormat) {
    const draft = providerDrafts.get(String(ctx.chat.id)) || {};
    draft.apiFormat = apiFormat === 'anthropic' ? 'anthropic' : 'openai';
    providerDrafts.set(String(ctx.chat.id), draft);
    chatSteps.set(String(ctx.chat.id), 'provider_name');
    return replyRichPanel(
        ctx,
        providerStepPanel({
            step: 2,
            title: '➕ Add AI Provider',
            intro: 'Kirim <b>nama provider</b> yang ingin kamu pakai.',
            draft,
            body: 'Nama ini hanya label tampilan di daftar provider, bebas kamu tentukan. Contoh:',
            pre: 'Provider Saya'
        })
    );
}

function urlButton(text, url) {
    return { text, url };
}

function richKeyboard(rows) {
    return { reply_markup: { inline_keyboard: rows } };
}

function escRichText(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
function inlineRich(value, parseMode) {
    let text = String(value ?? '');
    if (parseMode === 'HTML') {
        return text
            .replace(/<blockquote>/gi, '')
            .replace(/<\/blockquote>/gi, '')
            .replace(/<br\s*\/?>/gi, '<br>');
    }
    const placeholders = [];
    const hold = (html) => {
        placeholders.push(html);
        return `\u0001${placeholders.length - 1}\u0002`;
    };
    text = text.replace(/`([^`]+)`/g, (match, code) => hold(`<code>${escRichText(code)}</code>`));
    text = text.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (match, label, url) =>
        hold(`<a href="${escRichText(url)}">${escRichText(label)}</a>`)
    );
    text = escRichText(text);
    text = text.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<b>$2</b>');
    text = text.replace(/(^|[^_])_([^_\n]+)_/g, '$1<i>$2</i>');
    text = text.replace(/~~([^~]+)~~/g, '<s>$1</s>');
    text = text.replace(/\u0001(\d+)\u0002/g, (match, index) => placeholders[Number(index)]);
    return text;
}
function stripInlineMarkup(value) {
    return String(value ?? '')
        .replace(/<[^>]+>/g, '')
        .replace(/[*_`]/g, '')
        .trim();
}
function appendRichButtons(builder, extra = {}) {
    const keyboard = extra.reply_markup?.inline_keyboard;
    if (!Array.isArray(keyboard)) return;
    for (const row of keyboard) {
        const buttons = (Array.isArray(row) ? row : [row])
            .filter((button) => button && button.text)
            .map((button) => {
                const richButton = {
                    text: String(button.text)
                };
                if (button.callback_data) richButton.callbackData = String(button.callback_data);
                else if (button.url) richButton.url = String(button.url);
                else if (button.copy_text?.text)
                    richButton.copyText = String(button.copy_text.text);
                else if (button.web_app?.url) richButton.webAppUrl = String(button.web_app.url);
                else richButton.disabled = true;
                if (button.style) richButton.style = button.style;
                return richButton;
            });
        if (buttons.length) builder.buttonRow(buttons);
    }
}
function buildRichFromText(text, parseMode, extra = {}) {
    const builder = new RichHTML();
    const lines = String(text ?? '').split('\n');
    const nonEmptyLines = lines.filter((line) => line.trim());
    const waitingText = /^\s*[⏳💭]/.test(String(text ?? ''));
    const panelFooter = CHAT_WATERMARK || 'XvnSynC - t.me/luyatiem';
    const addMenuButton = () => {
        if (extra.aiMeta || extra.noFooter || extra.noMenuButton || extra.reply_markup) return;
        if (waitingText) return;
        builder.buttonRow([
            { text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }
        ]);
    };
    if (
        !extra.aiMeta &&
        nonEmptyLines.length === 1 &&
        stripInlineMarkup(nonEmptyLines[0]).length <= 140 &&
        !/^\s*```/.test(nonEmptyLines[0])
    ) {
        const plain = stripInlineMarkup(nonEmptyLines[0]);
        const statusTitle = /^[✅🎉]/.test(plain)
            ? '✅ Berhasil'
            : /^[⚠️❌⛔💥]/.test(plain)
              ? '⚠️ Perhatian'
              : /^[🛑]/.test(plain)
                ? '🛑 Dibatalkan'
                : /^[🗑]/.test(plain)
                  ? '🗑 Dihapus'
                  : /^[⏳💭⌛]/.test(plain)
                    ? '⏳ Mohon Tunggu'
                    : /^[ℹ️]/.test(plain)
                      ? 'ℹ️ Informasi'
                      : 'ℹ️ Informasi';
        builder.heading(2, statusTitle);
        builder.divider();
        builder.paragraph(inlineRich(nonEmptyLines[0].trim(), parseMode));
        appendRichButtons(builder, extra);
        addMenuButton();
        if (extra.noFooter !== true) builder.footer(escHtml(panelFooter));
        return builder;
    }
    if (!extra.aiMeta && nonEmptyLines.length) {
        const firstPlain = nonEmptyLines[0].trim();
        const hasHeading =
            /^\s*#{1,6}\s+/.test(firstPlain) ||
            /^(?:[^\w\s]{1,4}\s*)?(?:\*\*([^*]+)\*\*|\*([^*]+)\*|<b>([\s\S]+)<\/b>)$/i.test(firstPlain);
        if (!hasHeading) {
            builder.heading(2, waitingText ? '⏳ Mohon Tunggu' : 'ℹ️ Informasi');
            builder.divider();
        }
    }
    let index = 0;
    let firstBlock = true;
    const isBullet = (line) => /^\s*[•\-*]\s+/.test(line);
    const isNumbered = (line) => /^\s*\d+[.)]\s+/.test(line);
    const isKeyValue = (line) =>
        /^[^:\n]{2,60}:\s+\S/.test(stripInlineMarkup(line)) && !/^https?:/i.test(line.trim());
    const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
    const isFence = (line) => /^\s*```/.test(line);
    const isDivider = (line) => /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line);
    const isQuote = (line) => /^\s*>\s?/.test(line);
    while (index < lines.length) {
        const line = lines[index];
        if (!line.trim()) {
            index += 1;
            continue;
        }
        if (isFence(line)) {
            const language = line.trim().replace(/^```/, '').trim() || undefined;
            const codeLines = [];
            index += 1;
            while (index < lines.length && !isFence(lines[index])) {
                codeLines.push(lines[index]);
                index += 1;
            }
            index += 1;
            const codeText = codeLines.join('\n');
            if (extra.aiMeta && codeText.length > 1500 && typeof builder.details === 'function') {
                builder.details(
                    `📄 ${language || 'code'} (${codeText.length} karakter) — ketuk untuk buka`,
                    `<pre>${escHtml(codeText)}</pre>`
                );
            } else {
                builder.pre(codeText, language);
            }
            firstBlock = false;
            continue;
        }
        if (isDivider(line)) {
            builder.divider();
            index += 1;
            firstBlock = false;
            continue;
        }
        const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
        const boldOnlyMatch = line
            .trim()
            .match(/^([^\w\s]{1,4}\s*)?(?:\*\*([^*]+)\*\*|\*([^*]+)\*|<b>([\s\S]+)<\/b>)$/i);
        if (headingMatch) {
            builder.heading(
                Math.max(2, Math.min(4, headingMatch[1].length + 1)),
                inlineRich(headingMatch[2], parseMode)
            );
            if (!extra.aiMeta && firstBlock) builder.divider();
            index += 1;
            firstBlock = false;
            continue;
        }
        if (boldOnlyMatch && (firstBlock || stripInlineMarkup(line).length <= 80)) {
            builder.heading(
                2,
                inlineRich(
                    `${boldOnlyMatch[1] || ''}${boldOnlyMatch[2] || boldOnlyMatch[3] || boldOnlyMatch[4]}`,
                    parseMode
                )
            );
            if (!extra.aiMeta && firstBlock) builder.divider();
            index += 1;
            firstBlock = false;
            continue;
        }
        if (isTableRow(line)) {
            const rows = [];
            while (index < lines.length && isTableRow(lines[index])) {
                const cells = lines[index]
                    .trim()
                    .replace(/^\||\|$/g, '')
                    .split('|')
                    .map((cell) => cell.trim());
                if (!cells.every((cell) => /^:?-{3,}:?$/.test(cell))) {
                    rows.push(cells.map((cell) => inlineRich(cell, parseMode)));
                }
                index += 1;
            }
            if (rows.length) {
                builder.table(rows, {
                    bordered: true,
                    striped: true,
                    hasHeader: true
                });
            }
            firstBlock = false;
            continue;
        }
        if (isBullet(line)) {
            const items = [];
            while (index < lines.length && isBullet(lines[index])) {
                items.push(lines[index].replace(/^\s*[•\-*]\s+/, '').trim());
                index += 1;
            }
            const splitItems = items.map((item) => {
                const plain = stripInlineMarkup(item);
                const separator = plain.match(/^(.{1,80}?)\s+[—–-]\s+(.+)$/);
                return separator ? [separator[1], separator[2]] : null;
            });
            if (!extra.aiMeta && items.length >= 2 && splitItems.every(Boolean)) {
                builder.table(
                    [
                        ['Item', 'Keterangan'],
                        ...splitItems.map(([name, description]) => [
                            inlineRich(name, parseMode),
                            inlineRich(description, parseMode)
                        ])
                    ],
                    {
                        bordered: true,
                        striped: true,
                        hasHeader: true
                    }
                );
            } else {
                builder.ul(...items.map((item) => inlineRich(item, parseMode)));
            }
            firstBlock = false;
            continue;
        }
        if (isNumbered(line)) {
            const rows = [];
            const items = [];
            while (index < lines.length && isNumbered(lines[index])) {
                const match = lines[index].match(/^\s*(\d+)[.)]\s+(.+)$/);
                rows.push([match[1], inlineRich(match[2], parseMode)]);
                items.push(inlineRich(match[2], parseMode));
                index += 1;
            }
            if (extra.aiMeta) {
                builder.ol(...items);
            } else {
                builder.table([['No', 'Item'], ...rows], {
                    bordered: true,
                    striped: true,
                    hasHeader: true
                });
            }
            firstBlock = false;
            continue;
        }
        if (isQuote(line)) {
            const quoteLines = [];
            while (index < lines.length && isQuote(lines[index])) {
                quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
                index += 1;
            }
            builder.blockQuote(
                quoteLines.map((quoteLine) => inlineRich(quoteLine, parseMode)).join('<br>')
            );
            firstBlock = false;
            continue;
        }
        if (isKeyValue(line)) {
            const rows = [];
            while (index < lines.length && isKeyValue(lines[index])) {
                const plain = stripInlineMarkup(lines[index]);
                const separatorAt = plain.indexOf(':');
                rows.push([
                    inlineRich(plain.slice(0, separatorAt).trim(), parseMode),
                    inlineRich(plain.slice(separatorAt + 1).trim(), parseMode)
                ]);
                index += 1;
            }
            if (rows.length >= (extra.aiMeta ? 3 : 2)) {
                builder.table([['Information', 'Detail'], ...rows], {
                    bordered: true,
                    striped: true,
                    hasHeader: true
                });
            } else {
                for (const row of rows) {
                    builder.paragraph(`<b>${row[0]}:</b> ${row[1]}`);
                }
            }
            firstBlock = false;
            continue;
        }
        const paragraphLines = [];
        while (
            index < lines.length &&
            lines[index].trim() &&
            !isBullet(lines[index]) &&
            !isNumbered(lines[index]) &&
            !isTableRow(lines[index]) &&
            !isFence(lines[index]) &&
            !isDivider(lines[index]) &&
            !isQuote(lines[index]) &&
            !/^\s*#{1,6}\s+/.test(lines[index])
        ) {
            paragraphLines.push(lines[index].trim());
            index += 1;
        }
        if (paragraphLines.length) {
            builder.paragraph(
                paragraphLines.map((item) => inlineRich(item, parseMode)).join('<br>')
            );
        }
        firstBlock = false;
    }
    if (extra.aiMeta) {
        builder.divider();
        const toolNote = extra.aiMeta.tools ? ` • 🔧 ${escHtml(extra.aiMeta.tools)}` : '';
        builder.paragraph(
            `⏱ ${escHtml(extra.aiMeta.elapsed)}s • <code>${escHtml(modelIdOnly(extra.aiMeta.model))}</code>${toolNote}`
        );
    }
    appendRichButtons(builder, extra);
    addMenuButton();
    if (extra.noFooter !== true) builder.footer(escHtml(panelFooter));
    return builder;
}
async function safeReply(ctx, text, extra = {}) {
    const content = String(text ?? '');
    const chunks = chunkRichText(content, 30000);
    const options = richOptions(extra);
    let lastMessage = null;
    delete options.reply_markup;
    if (extra.replace !== false) {
        await deletePreviousPanel(ctx);
    }
    try {
        for (let index = 0; index < chunks.length; index += 1) {
            const chunkOptions = index === chunks.length - 1 ? { ...options } : {};
            if (index === 0 && options.reply_parameters) {
                chunkOptions.reply_parameters = options.reply_parameters;
            } else if (index > 0) {
                delete chunkOptions.reply_parameters;
            }
            const chunkExtra =
                index === chunks.length - 1
                    ? { ...extra, noMenuButton: extra.noMenuButton || !isPrivileged(ctx) }
                    : {};
            const richPayload = buildRichFromText(
                chunks[index],
                extra.parse_mode,
                chunkExtra
            ).build();
            lastMessage = await ctx.sendRichMessage(richPayload, chunkOptions);
        }
        return trackPanelMessage(ctx, lastMessage, isReplaceablePanel(content, extra));
    } catch (richError) {
        logger.warn('[telegram] Rich reply gagal, memakai pesan biasa:', richError.message);
        const fallbackChunks = chunkText(content, 3800);
        for (let index = 0; index < fallbackChunks.length; index += 1) {
            const fallbackExtra =
                index === fallbackChunks.length - 1
                    ? {
                          ...extra
                      }
                    : {};
            delete fallbackExtra.replace;
            delete fallbackExtra.replaceable;
            delete fallbackExtra.aiMeta;
            delete fallbackExtra.noFooter;
            delete fallbackExtra.noMenuButton;
            if (index === 0 && extra.reply_parameters) {
                fallbackExtra.reply_parameters = extra.reply_parameters;
            } else if (index > 0) {
                delete fallbackExtra.reply_parameters;
            }
            try {
                lastMessage = await ctx.reply(fallbackChunks[index], fallbackExtra);
            } catch (replyError) {
                if (!fallbackExtra.parse_mode) {
                    throw replyError;
                }
                delete fallbackExtra.parse_mode;
                lastMessage = await ctx.reply(fallbackChunks[index], fallbackExtra);
            }
        }
        return trackPanelMessage(ctx, lastMessage, isReplaceablePanel(content, extra));
    }
}
async function safeEdit(ctx, msgId, text, extra = {}) {
    const content = String(text ?? '');
    const options = richOptions(extra);
    delete options.reply_parameters;
    const richPayload = buildRichFromText(content, extra.parse_mode, {
        ...extra,
        noMenuButton: extra.noMenuButton || !isPrivileged(ctx)
    }).build();
    delete options.reply_markup;
    try {
        const edited = await ctx.telegram.editMessageText(
            ctx.chat.id,
            msgId,
            undefined,
            undefined,
            {
                ...options,
                rich_message: richPayload
            }
        );
        trackPanelMessage(
            ctx,
            {
                message_id: msgId
            },
            isReplaceablePanel(content, extra)
        );
        return edited;
    } catch (richError) {
        if (richError.message?.includes('message is not modified')) {
            trackPanelMessage(
                ctx,
                {
                    message_id: msgId
                },
                isReplaceablePanel(content, extra)
            );
            return;
        }
        try {
            await ctx.telegram.deleteMessage(ctx.chat.id, msgId);
        } catch {}
        return safeReply(ctx, content, {
            ...extra,
            replace: false
        });
    }
}
function buildTelegramContext(ctx, dir, session) {
    const u = ctx.from || {};
    const name =
        [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || String(u.id || '');
    const chatType = ctx.chat?.type || 'private';
    const uctx = getContext(ctx);
    const ghInfo = fs.existsSync(path.join(uctx.userHome, '.config/gh/hosts.yml'))
        ? 'Aktif'
        : 'Nonaktif';
    const vcInfo =
        fs.existsSync(path.join(uctx.userHome, '.vercel/auth.json')) ||
        fs.existsSync(path.join(uctx.userHome, '.config/com.vercel.cli/auth.json'))
            ? 'Aktif'
            : 'Nonaktif';
    const personaPart = personaLib.buildPersonaPrompt(session);
    const activeProvider = providers.getActivePublic();
    const customProvider = activeProvider.type === 'custom';
    const engineDescription = customProvider
        ? 'Kamu dijalankan melalui custom AI API gateway. Mode ini hanya mendukung percakapan teks; kamu tidak memiliki akses langsung ke terminal, file workspace, MCP, atau tools AGY.'
        : 'Kamu dijalankan via bot Telegram Antigravity (Node.js + agy CLI) di VPS.';
    const workspaceRules = customProvider
        ? `Workspace user: ${dir}. Kamu tidak memiliki akses langsung untuk membaca atau mengubah file di dalamnya pada mode provider eksternal.
`
        : `1. Kamu HANYA BOLEH membaca, membuat, mengedit, atau menjalankan perintah di dalam folder Workspace user ini: ${dir}
2. DILARANG KERAS mengakses, membaca, atau mengubah file di luar ${dir} (seperti .., /home/container, bot.js, .env, atau folder user lain). Sistem pengawas otomatis akan mematikan prosesmu jika melanggar.
Workspace adalah folder di server yang ter-mount via --add-dir. Upload file dari Telegram otomatis masuk workspace. Jika kamu membuat/mengedit file, sebutkan path lengkapnya agar bot bisa mengirim file tersebut ke Telegram.
`;
    return (
        `[KONTEKS TELEGRAM — jangan abaikan]
${engineDescription}
User: ${name} (@${u.username || '-'}, id=${u.id}) | Chat: ${chatType} ${ctx.chat.id} | Workspace: ${dir}
Provider: ${activeProvider.providerName} | Model: ${session.model} | Mode: ${session.mode || 'auto'} | Effort: ${session.effort || 'medium'}${session.agent ? ` | Agent: ${session.agent}` : ''}
${
    customProvider
        ? ''
        : `Akses CLI: GitHub (${ghInfo}) | Vercel (${vcInfo})
`
}Waktu: ${new Date().toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta'
        })} WIB
[ATURAN KEAMANAN & ISOLASI KETAT — WAJIB DIPATUHI]
${workspaceRules}
[FORMAT JAWABAN — RICH MESSAGE TELEGRAM]
Jawabanmu dirender sebagai satu Rich Message Telegram. Format yang rapi: mulai dengan heading singkat (## Judul) kalau jawabannya panjang, paragraf pendek, bullet list (- item) untuk daftar, numbered list (1. item) untuk langkah/opsi, **bold** untuk penekanan dan label penting, tabel markdown HANYA untuk data tabular beneran, code block selalu pakai penanda bahasa (js/json/dll). Hindari dinding teks panjang tanpa struktur, hindari tabel No|Item untuk prosa, dan jangan ulangi pertanyaan user. Jawaban pendek cukup 1-3 kalimat tanpa heading.
[SKILL SCRAPING DEFAULT — WAJIB UNTUK TUGAS SCRAPE/SNIFF]
Kalau user minta scrape/scraping/sniff website atau APK, atau cuma kirim URL + deskripsi/contoh input: ikuti format hasil akhir scraper di ${path.join(uctx.workspaceDir, 'scraper-format.md')} (baca file .md itu sampai habis sebelum mulai, itu format akhir code scraper, bukan skill scraping). Investigasi dulu situsnya, jangan nebak endpoint/selector.
Format hasil akhir WAJIB: JavaScript CommonJS, indentasi 4 space, code bersih tanpa komentar // (kecuali block header Judul/Base URL/Author XvnSynC - t.me/luyatiem/Deskripsi/Channel Telegram https://t.me/aboutvin7x/Channel WhatsApp https://whatsapp.com/channel/0029VbEGQYwFMqrOXqPPdz3W), export object named functions, Node built-ins di-require eksplisit, result JSON { creator: "XvnSynC - t.me/luyatiem", status, result } selengkap mungkin, default limit 10 tapi support lebih, support input URL gambar + path file lokal kalau relevan.
WAJIB tes sendiri di server ini pakai contoh input user (node --check + jalankan beneran); kalau perlu dependency seperti playwright/cheerio, install sendiri (npm/pip). Error: perbaiki + retest maksimal 2x; tetap error: bilang apa adanya, jangan kirim code seolah work. Work: kirim penjelasan singkat + result JSON ASLI hasil tes kamu + code (pendek: code block; panjang >3500 karakter: simpan file .js di workspace, bot otomatis mengirimnya, sebutkan nama file). JANGAN upload ke GitHub kecuali diminta.
` + personaPart
    );
}
const bot = new Telegraf(TOKEN, {
    handlerTimeout: 600_000
});
bot.use(async (ctx, next) => {
    if (isPrivileged(ctx)) {
        if (ctx.callbackQuery) {
            ctx.answerCbQuery().catch(() => {});
        }
        return next();
    }
    if (ctx.callbackQuery) {
        await ctx
            .answerCbQuery(
                getIsPublic()
                    ? '⛔ Tombol menu tidak tersedia. Kamu hanya bisa nge-prompt langsung ke AI.'
                    : '⛔ Bot sedang mode Private, akses dibatasi.',
                { show_alert: true }
            )
            .catch(() => {});
        return;
    }
    if (!ctx.message) return;
    if (!getIsPublic()) return deny(ctx);
    const incomingText = String(ctx.message.text || ctx.message.caption || '').trim();
    if (incomingText.startsWith('/')) {
        const typed = incomingText.slice(1).split(/\s+/)[0].split('@')[0].toLowerCase();
        if (['start', 'help', 'menu'].includes(typed)) return next();
        return denyPromptOnly(ctx);
    }
    return next();
});
const MENU_BANNER = 'https://f.top4top.io/p_4014ejt871.jpg';
function escHtml(t) {
    return String(t ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
function buildCommandRows(ctx) {
    const commandRows = [
        ['/start', 'Buka menu utama'],
        ['/login', 'Login Google Antigravity'],
        ['/addaccount', 'Tambah akun cadangan'],
        ['/listaccount', 'Daftar akun dan kuota'],
        ['/switchaccount', 'Ganti akun aktif'],
        ['/quota', 'Periksa kuota akun'],
        ['/status', 'Status bot dan sesi'],
        ['/models', 'Lihat model Antigravity (AGY) yang tersedia'],
        ['/model', 'Ganti model global (AGY atau custom provider)'],
        ['/mode', 'Atur mode agent'],
        ['/effort', 'Atur reasoning effort'],
        ['/persona', 'Atur karakter AI'],
        ['/cancel', 'Batalkan proses aktif'],
        ['/skills', 'Kelola skills'],
        ['/plugin', 'Kelola plugin'],
        ['/mcp', 'Kelola MCP server'],
        ['/files', 'Lihat workspace'],
        ['/get', 'Unduh file workspace'],
        ['/cat', 'Baca file teks'],
        ['/rm', 'Hapus file workspace'],
        ['/new', 'Mulai sesi baru']
    ];
    if (isOwner(ctx)) {
        commandRows.push(
            ['/provider', 'Kelola AI provider dan gateway'],
            ['/owner', 'Buka panel owner'],
            ['/broadcast', 'Kirim pengumuman'],
            ['/backup', 'Backup script bot (zip)']
        );
    }
    return commandRows;
}
async function sendCommandList(ctx) {
    const commandRows = buildCommandRows(ctx);
    const menu = new RichHTML()
        .heading(2, '⌘ Daftar Command')
        .divider()
        .table(
            [
                ['Command', 'Fungsi'],
                ...commandRows.map(([command, description]) => [
                    `<code>${command}</code>`,
                    escHtml(description)
                ])
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .buttonRow([
            {
                text: '⬅️ Kembali ke Menu',
                callbackData: 'act:back_menu',
                style: 'primary'
            }
        ]);
    try {
        return await sendRichPanel(ctx, menu.build());
    } catch (error) {
        logger.warn(
            '[commands] Rich Message gagal, menggunakan tampilan kompatibel:',
            error.message
        );
        const text = [
            '<b>⌘ Daftar Command</b>',
            '',
            ...commandRows.map(
                ([command, description]) => `<code>${command}</code> — ${escHtml(description)}`
            )
        ].join('\n');
        return safeReply(ctx, text, {
            parse_mode: 'HTML',
            ...richKeyboard([
                [
                    {
                        ...callbackButton('⬅️ Kembali ke Menu', 'act:back_menu'),
                        style: 'primary'
                    }
                ]
            ])
        });
    }
}
bot.action('act:commands', async (ctx) => {
    try {
        await ctx.answerCbQuery();
    } catch {}
    return sendCommandList(ctx);
});
async function sendMenuCard(ctx) {
    const ver = await agy.agyVersion().catch(() => ({
        ok: false,
        version: 'unknown'
    }));
    const session = getSession(ctx.chat.id);
    const personaDisplay = session.persona
        ? `${escHtml(session.persona.slice(0, 32))}…`
        : 'Default';
    const menu = new RichHTML()
        .photo(MENU_BANNER)
        .heading(1, `🤖 ${escHtml(BOT_NAME)}`)
        .paragraph(
            providers.getActivePublic().type === 'custom'
                ? 'Asisten AI dengan custom API gateway. Model global dikelola oleh owner.'
                : 'Asisten AI berbasis Google Antigravity CLI. Kelola akun, sesi, model, dan workspace langsung dari Telegram.'
        )
        .divider()
        .heading(3, '📊 Status Sesi')
        .table(
            [
                ['Information', 'Detail'],
                ['Agy CLI', escHtml(ver.version || 'unknown')],
                ['Provider', escHtml(providers.getActivePublic().providerName)],
                ['Model Global', escHtml(session.model)],
                ['Mode', escHtml(session.mode)],
                ['Effort', escHtml(session.effort || 'medium')],
                ['Persona', personaDisplay]
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .divider()
        .paragraph('🛡️ <b>Privasi &amp; Isolasi</b>')
        .ul(
            'Setiap pengguna memiliki workspace dan sesi terpisah.',
            'Autentikasi menggunakan alur OAuth resmi.',
            'Data akun dan proyek pengguna tidak ditampilkan kepada pengguna lain.'
        )
        .divider();
    if (!isPrivileged(ctx)) {
        menu.paragraph(
            '💬 <b>Mode Prompt Saja</b> — kamu hanya bisa nge-prompt atau bertanya langsung ke AI. Tombol menu dan command tidak tersedia untuk akunmu.'
        );
    }
    const menuButtons = [
        [
            {
                text: '➕ Tambah Akun',
                callbackData: 'act:addaccount',
                style: 'success'
            },
            {
                text: '🔄 Cek Kuota',
                callbackData: 'act:quota',
                style: 'primary'
            }
        ],
        [
            {
                text: '📁 Workspace',
                callbackData: 'act:files',
                style: 'primary'
            },
            {
                text: '🆕 Sesi Baru',
                callbackData: 'act:new',
                style: 'danger'
            }
        ],
        [
            {
                text: '⌘ Daftar Command',
                callbackData: 'act:commands',
                style: 'primary'
            }
        ]
    ];
    if (isOwner(ctx)) {
        menuButtons.push([
            {
                text: '🔌 Provider',
                callbackData: 'owner:providers',
                style: 'primary'
            },
            {
                text: '👑 Panel Owner',
                callbackData: 'act:owner',
                style: 'primary'
            }
        ]);
    }
    if (!isPrivileged(ctx)) menuButtons.length = 0;
    for (const row of menuButtons) {
        menu.buttonRow(row);
    }
    menu.footer('Powered by XvnSynC - t.me/luyatiem');
    try {
        return await sendRichPanel(ctx, menu.build());
    } catch (error) {
        logger.warn('[menu] Rich Message gagal, menggunakan tampilan kompatibel:', error.message);
        const fallbackText = [
            `<b>${escHtml(BOT_NAME)}</b>`,
            '',
            '<b>Status Sesi</b>',
            `Agy CLI: <code>${escHtml(ver.version || 'unknown')}</code>`,
            `Model: <code>${escHtml(session.model)}</code>`,
            `Mode: <code>${escHtml(session.mode)}</code>`,
            `Effort: <code>${escHtml(session.effort || 'medium')}</code>`,
            `Persona: <code>${personaDisplay}</code>`,
            '',
            '🛡️ Workspace dan sesi setiap pengguna terisolasi.'
        ].join('\n');
        const buttons = [
            [
                {
                    ...callbackButton('➕ Tambah Akun', 'act:addaccount'),
                    style: 'success'
                },
                {
                    ...callbackButton('🔄 Cek Kuota', 'act:quota'),
                    style: 'primary'
                }
            ],
            [
                {
                    ...callbackButton('📁 Workspace', 'act:files'),
                    style: 'primary'
                },
                {
                    ...callbackButton('🆕 Sesi Baru', 'act:new'),
                    style: 'danger'
                }
            ],
            [
                {
                    ...callbackButton('⌘ Daftar Command', 'act:commands'),
                    style: 'primary'
                }
            ]
        ];
        if (isOwner(ctx)) {
            buttons.push([
                {
                    ...callbackButton('🔌 Provider', 'owner:providers'),
                    style: 'primary'
                },
                {
                    ...callbackButton('👑 Panel Owner', 'act:owner'),
                    style: 'primary'
                }
            ]);
        }
        if (!isPrivileged(ctx)) buttons.length = 0;
        return safeReply(ctx, fallbackText, {
            parse_mode: 'HTML',
            ...(buttons.length ? richKeyboard(buttons) : { noMenuButton: true })
        });
    }
}
bot.start(sendMenuCard);
bot.help(sendMenuCard);
bot.command('menu', sendMenuCard);
async function sendStatusPanel(ctx) {
    const uctx = getContext(ctx);
    const ver = await agy.agyVersion().catch(() => ({
        ok: false
    }));
    const q = await agy.getQuota(uctx).catch(() => ({
        ok: false
    }));
    const gh = await agy.checkGithubAuth(uctx).catch(() => ({
        ok: false
    }));
    const vc = await agy.checkVercelAuth(uctx).catch(() => ({
        ok: false
    }));
    const s = getSession(ctx.chat.id);
    const files = listFiles(wsDir(ctx.chat.id));
    const isRunning = activeProcesses.has(String(ctx.chat.id));
    const activeAcc = accounts.getActiveAccount(uctx);
    const accList = accounts.listAccounts(uctx);
    const loginState = q.ok
        ? '✅ Terautentikasi'
        : q.needLogin
          ? '❌ Belum login (/login)'
          : `⚠️ ${esc((q.error || '').slice(0, 200))}`;
    const personaDisplay = esc(personaLib.displayPersona(s, 40, 'Default (Standar)'));
    const ghDisplay = gh.ok
        ? `✅ @${esc(gh.user?.login || 'ok')}`
        : '❌ Belum terhubung (/githubauth)';
    const vcDisplay = vc.ok ? `✅ ${esc(vc.username)}` : '❌ Belum terhubung (/vercelauth)';
    const accDisplay = activeAcc
        ? `${esc(activeAcc.email)} (${accList.length} akun terdaftar)`
        : 'Belum ada akun';
    const status = new RichHTML()
        .heading(2, `📊 Status ${escHtml(BOT_NAME)}`)
        .heading(3, '🔐 Akun & Login')
        .table(
            [
                ['Information', 'Detail'],
                ['Agy CLI', `<code>${escHtml(ver.version || 'ok')}</code>`],
                ['Path CLI', `<code>${escHtml(agy.AGY)}</code>`],
                ['Akun Antigravity', escHtml(accDisplay)],
                ['Status Login', escHtml(loginState)],
                ['GitHub', escHtml(ghDisplay)],
                ['Vercel', escHtml(vcDisplay)]
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .divider()
        .heading(3, '🤖 Sesi & Model')
        .table(
            [
                ['Information', 'Detail'],
                ['Provider Aktif', escHtml(providers.getActivePublic().providerName)],
                ['Model Global', `<code>${escHtml(s.model)}</code>`],
                ['Persona', escHtml(personaDisplay)],
                ['Mode', `<code>${escHtml(s.mode || 'auto')}</code>`],
                ['Effort', `<code>${escHtml(s.effort || 'medium')}</code>`],
                ['Agent', `<code>${escHtml(s.agent || 'default')}</code>`],
                ['Proses Aktif', isRunning ? '⏳ Sedang berjalan' : 'Idle'],
                ['Riwayat Chat', `${s.history.length} pesan`]
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .divider()
        .heading(3, '📁 Workspace & Akses')
        .table(
            [
                ['Information', 'Detail'],
                ['Workspace', `<code>${escHtml(wsDir(ctx.chat.id))}</code>`],
                ['Jumlah Berkas', `${files.filter((f) => !f.isDir).length} berkas`],
                [
                    'Mode Akses',
                    getIsPublic() ? '🟢 Public (Semua user)' : '🔴 Private (Hanya Whitelist)'
                ],
                ['Watermark', CHAT_WATERMARK ? escHtml(CHAT_WATERMARK) : 'Nonaktif'],
                ['Whitelist', ALLOWED.length ? escHtml(ALLOWED.join(', ')) : 'None']
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .divider()
        .buttonRow([
            {
                text: '⬅️ Kembali ke Menu',
                callbackData: 'act:back_menu',
                style: 'primary'
            },
            {
                text: '🔄 Cek Kuota',
                callbackData: 'act:quota',
                style: 'primary'
            }
        ])
        .footer('Powered by XvnSynC - t.me/luyatiem');
    try {
        return await sendRichPanel(ctx, status.build());
    } catch (error) {
        logger.warn('[status] Rich Message gagal, menggunakan tampilan kompatibel:', error.message);
        return safeReply(ctx, `📊 Status ${esc(BOT_NAME)}`, {
            parse_mode: 'Markdown'
        });
    }
}
bot.command('status', sendStatusPanel);
async function sendQuotaPanel(ctx) {
    const uctx = getContext(ctx);
    const wait = await replyRichPanel(ctx, noticePanel('⏳ Memeriksa Kuota…'));
    const q = await agy.getQuota(uctx);
    if (q.ok) {
        const detail = q.j?.response
            ? String(q.j.response).slice(0, 3000)
            : JSON.stringify(q.j, null, 2).slice(0, 3000);
        return editRichPanel(
            ctx,
            wait.message_id,
            richPanel({
                title: '✅ Informasi Kuota',
                pre: detail,
                buttons: [
                    [
                        { text: '🔄 Cek Kuota Lagi', callbackData: 'act:quota', style: 'primary' },
                        {
                            text: '⬅️ Kembali ke Menu',
                            callbackData: 'act:back_menu',
                            style: 'primary'
                        }
                    ]
                ]
            })
        );
    }
    if (q.needLogin) {
        return editRichPanel(
            ctx,
            wait.message_id,
            richPanel({
                title: '❌ Belum Login',
                intro: 'Silakan jalankan <code>/login</code> terlebih dahulu.',
                pre: String(q.error || '').slice(0, 500),
                buttons: [[{ text: '🔐 Login', callbackData: 'act:addaccount', style: 'success' }]]
            })
        );
    }
    return editRichPanel(
        ctx,
        wait.message_id,
        richPanel({
            title: '⚠️ Gagal Memeriksa Kuota',
            pre: String(q.error || '').slice(0, 1500),
            buttons: [[{ text: '🔄 Coba Lagi', callbackData: 'act:quota', style: 'primary' }]]
        })
    );
}

bot.command('quota', async (ctx) => sendQuotaPanel(ctx));
async function sendModelsPanel(ctx) {
    const active = providers.getActivePublic();
    const panel = richPanel({
        title: '📊 Model Global Aktif',
        rows: [
            ['Provider', `<code>${escHtml(active.providerName)}</code>`],
            ['Model', `<code>${escHtml(active.model)}</code>`]
        ],
        body:
            active.type === 'custom'
                ? 'Semua pengguna menggunakan model yang dipilih owner. Model global saat ini berasal dari custom AI provider, bukan Google Antigravity. Gunakan <code>/provider</code> untuk melihat daftar model dari provider eksternal.'
                : 'Semua pengguna menggunakan model yang dipilih owner.',
        footerText: ''
    });
    if (isOwner(ctx)) {
        const result = await agy.listModels(getContext(ctx));
        if (result.ok) {
            panel.divider();
            panel.heading(3, `📜 Model Antigravity (${result.models.length})`);
            panel.table(
                [
                    ['No', 'Model'],
                    ...result.models
                        .slice(0, 40)
                        .map((item, index) => [
                            String(index + 1),
                            `<code>${escHtml(item.id)}</code>`
                        ])
                ],
                { bordered: true, striped: true, hasHeader: true }
            );
            if (result.models.length > 40) {
                panel.paragraph(`… dan ${result.models.length - 40} model lainnya.`);
            }
        }
    }
    panel.buttonRow([
        { text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }
    ]);
    appendPanelFooter(panel);
    return replyRichPanel(ctx, panel);
}
bot.command('models', sendModelsPanel);
async function handleModelCommand(ctx, modelArg) {
    if (!isOwner(ctx)) {
        return replyRichPanel(
            ctx,
            noticePanel(
                '⛔ Model AI Ditentukan Owner',
                'Kamu otomatis menggunakan model global yang sedang aktif.'
            )
        );
    }
    const arg =
        modelArg !== undefined
            ? modelArg
            : (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    if (!arg) {
        const active = providers.getActivePublic();
        return replyRichPanel(
            ctx,
            richPanel({
                title: '🤖 Model Global',
                rows: [
                    ['Model Saat Ini', `<code>${escHtml(active.model)}</code>`],
                    ['Provider', `<code>${escHtml(active.providerName)}</code>`]
                ],
                body: 'Gunakan <code>/model &lt;model-id&gt;</code> untuk mengganti model global — boleh model Antigravity atau model dari custom provider. Bot otomatis mendeteksi asal modelnya.'
            })
        );
    }
    try {
        const owner = providers.resolveModelOwner(arg);
        const active = owner
            ? providers.setActiveCustom(owner.id, arg)
            : providers.setActiveAgy(arg);
        return replyRichPanel(
            ctx,
            richPanel({
                title: '✅ Model Global Berhasil Diganti',
                rows: [
                    ['Provider', `<b>${escHtml(active.providerName)}</b>`],
                    ['Model', `<code>${escHtml(active.model)}</code>`]
                ],
                body: 'Semua pengguna sekarang menggunakan model ini.'
            })
        );
    } catch (error) {
        return safeReply(ctx, `⚠️ ${esc(error.message)}`);
    }
}
bot.command('model', async (ctx) => handleModelCommand(ctx));
bot.command('provider', async (ctx) => {
    if (!isOwner(ctx)) {
        return safeReply(ctx, '⛔ Pengelolaan AI provider hanya tersedia untuk owner.');
    }
    const args = (ctx.message.text || '').trim().split(/\s+/).slice(1);
    const action = (args.shift() || 'help').toLowerCase();
    const active = providers.getActivePublic();
    if (action === 'add') {
        return startProviderAdd(ctx);
    }
    if (action === 'list') {
        const items = providers.listProviders();
        const builder = richPanel({
            title: `📋 AI Providers (${items.length})`,
            rows: [
                ['Provider Aktif', escHtml(active.providerName)],
                ['Model Aktif', `<code>${escHtml(active.model)}</code>`]
            ],
            footerText: ''
        });
        if (items.length) {
            builder.divider();
            builder.table(
                [
                    ['No', 'Provider', 'ID', 'Format', 'Model'],
                    ...items.map((item, index) => [
                        String(index + 1),
                        `<b>${escHtml(item.name)}</b>`,
                        `<code>${escHtml(item.id)}</code>`,
                        providerFormatLabel(item.apiFormat),
                        `${item.models.length} model`
                    ])
                ],
                { bordered: true, striped: true, hasHeader: true }
            );
        } else {
            builder.paragraph('Belum ada custom provider.');
        }
        builder.buttonRow([
            { text: '➕ Add Provider', callbackData: 'provider:add', style: 'success' },
            { text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }
        ]);
        appendPanelFooter(builder);
        return replyRichPanel(ctx, builder);
    }
    if (action === 'addmodels' || (action === 'model' && (args[0] || '').toLowerCase() === 'add')) {
        if (action === 'model') args.shift();
        const providerId = args.shift();
        if (!providerId) {
            return replyRichPanel(
                ctx,
                richPanel({
                    title: '➕ Tambah Model (Bulk)',
                    intro: 'Format perintahnya:',
                    pre: '/provider addmodels <provider-id>',
                    body: 'Setelah itu kirim daftar Model ID sekaligus, satu baris satu model.',
                    buttons: [
                        [
                            {
                                text: '📋 Provider List',
                                callbackData: 'provider:list',
                                style: 'primary'
                            }
                        ]
                    ]
                })
            );
        }
        const inlineModels = parseModelIds(args.join(' '));
        if (!inlineModels.length) return startBulkModels(ctx, providerId);
        try {
            const { item, saved, added } = saveBulkModels(providerId, inlineModels);
            return replyRichPanel(
                ctx,
                richPanel({
                    title: '✅ Model Berhasil Ditambahkan',
                    rows: [
                        ['Provider', `<b>${escHtml(item.name)}</b>`],
                        ['Model Baru', `<code>${added} model</code>`],
                        ['Total Tersimpan', `<code>${saved.length} model</code>`]
                    ],
                    items: inlineModels
                        .slice(0, 20)
                        .map((model) => `<code>${escHtml(model)}</code>`),
                    buttons: [
                        [
                            {
                                text: '📋 Provider List',
                                callbackData: 'provider:list',
                                style: 'primary'
                            }
                        ]
                    ]
                })
            );
        } catch (error) {
            return safeReply(ctx, `⚠️ ${esc(error.message)}`);
        }
    }
    if (action === 'use') {
        const providerId = args.shift();
        const modelId = args.join(' ').trim();
        if (!providerId || !modelId) {
            return safeReply(
                ctx,
                'Format: <code>/provider use &lt;provider-id&gt; &lt;model-id&gt;</code>',
                {
                    parse_mode: 'HTML'
                }
            );
        }
        try {
            const selected = providers.setActiveCustom(providerId, modelId);
            return replyRichPanel(
                ctx,
                richPanel({
                    title: '✅ Model Global Berhasil Diubah',
                    rows: [
                        ['Provider', `<b>${escHtml(selected.providerName)}</b>`],
                        ['Format API', providerFormatLabel(selected.apiFormat)],
                        ['Model', `<code>${escHtml(selected.model)}</code>`]
                    ],
                    body: 'Semua pengguna akan memakai model ini.',
                    buttons: [
                        [
                            {
                                text: '🔌 AI Provider',
                                callbackData: 'owner:providers',
                                style: 'primary'
                            }
                        ]
                    ]
                })
            );
        } catch (error) {
            return safeReply(ctx, `⚠️ ${esc(error.message)}`);
        }
    }
    if (action === 'native') {
        const modelId = args.join(' ').trim();
        if (!modelId)
            return safeReply(ctx, 'Format: <code>/provider native &lt;model-id&gt;</code>', {
                parse_mode: 'HTML'
            });
        const selected = providers.setActiveAgy(modelId);
        return replyRichPanel(
            ctx,
            richPanel({
                title: '✅ Kembali ke Google Antigravity',
                rows: [['Model Global', `<code>${escHtml(selected.model)}</code>`]],
                buttons: [
                    [
                        {
                            text: '🔌 AI Provider',
                            callbackData: 'owner:providers',
                            style: 'primary'
                        }
                    ]
                ]
            })
        );
    }
    if (action === 'refresh') {
        const providerId = args[0];
        if (!providerId)
            return safeReply(ctx, 'Format: <code>/provider refresh &lt;provider-id&gt;</code>', {
                parse_mode: 'HTML'
            });
        const result = await providers.fetchModels(providerId);
        if (!result.ok) return safeReply(ctx, `⚠️ Gagal memperbarui model: ${esc(result.error)}`);
        const shown = result.models.slice(0, MODELS_PAGE_SIZE);
        const builder = richPanel({
            title: `✅ Daftar Model Diperbarui (${result.models.length})`,
            rows: [['Total Model', `<code>${result.models.length} model</code>`]],
            footerText: ''
        });
        builder.divider();
        builder.table(
            [
                ['No', 'Model'],
                ...shown.map((model, index) => [
                    String(index + 1),
                    `<code>${escHtml(model)}</code>`
                ])
            ],
            { bordered: true, striped: true, hasHeader: true }
        );
        if (result.models.length > MODELS_PAGE_SIZE) {
            builder.paragraph(
                `… dan ${result.models.length - MODELS_PAGE_SIZE} model lainnya. Gunakan /provider → 📜 Lihat Semua Model untuk melihat semuanya per halaman.`
            );
        }
        builder.buttonRow([
            { text: '📋 Provider List', callbackData: 'provider:list', style: 'primary' }
        ]);
        appendPanelFooter(builder);
        return replyRichPanel(ctx, builder);
    }
    if (action === 'remove') {
        const providerId = args[0];
        if (!providerId)
            return safeReply(ctx, 'Format: <code>/provider remove &lt;provider-id&gt;</code>', {
                parse_mode: 'HTML'
            });
        const removed = providers.removeProvider(providerId);
        return safeReply(
            ctx,
            removed
                ? '🗑 Provider dihapus. Jika provider tersebut sedang aktif, bot kembali ke model Antigravity default.'
                : '⚠️ Provider tidak ditemukan.'
        );
    }
    if (action === 'test') {
        if (active.type !== 'custom' || !active.providerId) {
            return safeReply(
                ctx,
                'ℹ️ Model aktif saat ini menggunakan Google Antigravity, bukan custom gateway.'
            );
        }
        const result = await providers.testConnection(active.providerId);
        return safeReply(
            ctx,
            result.ok ? `✅ ${esc(result.message)}` : `⚠️ Tes koneksi gagal: ${esc(result.error)}`
        );
    }
    if (action === 'models') {
        if (active.type !== 'custom' || !active.providerId) {
            return safeReply(
                ctx,
                'Model aktif menggunakan Google Antigravity. Gunakan /models untuk melihat ringkasan model.'
            );
        }
        const result = await providers.fetchModels(active.providerId);
        if (!result.ok) return safeReply(ctx, `⚠️ ${esc(result.error)}`);
        const shown = result.models.slice(0, MODELS_PAGE_SIZE);
        const builder = richPanel({
            title: `📜 Model dari ${escHtml(active.providerName)} (${result.models.length})`,
            rows: [
                ['Provider', `<b>${escHtml(active.providerName)}</b>`],
                ['Total Model', `<code>${result.models.length} model</code>`]
            ],
            footerText: ''
        });
        builder.divider();
        builder.table(
            [
                ['No', 'Model'],
                ...shown.map((model, index) => [
                    String(index + 1),
                    `<code>${escHtml(model)}</code>`
                ])
            ],
            { bordered: true, striped: true, hasHeader: true }
        );
        if (result.models.length > MODELS_PAGE_SIZE) {
            builder.paragraph(
                `… dan ${result.models.length - MODELS_PAGE_SIZE} model lainnya. Gunakan /provider → 📜 Lihat Semua Model untuk melihat semuanya per halaman.`
            );
        }
        builder.buttonRow([
            { text: '📋 Provider List', callbackData: 'provider:list', style: 'primary' }
        ]);
        appendPanelFooter(builder);
        return replyRichPanel(ctx, builder);
    }
    return sendProviderPanel(ctx);
});
bot.command('mode', async (ctx) => {
    const arg = (ctx.message.text || '').split(/\s+/)[1]?.toLowerCase().trim();
    const s = getSession(ctx.chat.id);
    const validModes = ['auto', 'plan', 'accept-edits'];
    if (!arg || !validModes.includes(arg)) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '⚙️ Mode Agent',
                rows: [['Mode Saat Ini', `<code>${escHtml(s.mode || 'auto')}</code>`]],
                items: [
                    '<code>auto</code> — Eksekusi otomatis',
                    '<code>plan</code> — Hanya rencana tanpa edit file',
                    '<code>accept-edits</code> — Langsung menerima perubahan kode'
                ],
                body: 'Pilih mode di bawah, atau ketik <code>/mode plan</code>',
                buttons: [
                    validModes.map((mode) => ({
                        text: mode,
                        callbackData: `mode:set:${mode}`,
                        style: mode === (s.mode || 'auto') ? 'success' : 'primary'
                    }))
                ]
            })
        );
    }
    s.mode = arg;
    persist();
    return safeReply(ctx, `✅ Mode agent diset ke \`${esc(arg)}\``, {
        parse_mode: 'Markdown'
    });
});
bot.command('effort', async (ctx) => {
    const arg = (ctx.message.text || '').split(/\s+/)[1]?.toLowerCase().trim();
    const s = getSession(ctx.chat.id);
    const valid = ['low', 'medium', 'high', 'xhigh', 'max'];
    if (!arg || !valid.includes(arg)) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '🧠 Reasoning Effort',
                rows: [['Effort Saat Ini', `<code>${escHtml(s.effort || 'medium')}</code>`]],
                body: 'Pilih effort di bawah, atau ketik <code>/effort high</code>',
                buttons: [
                    valid.map((level) => ({
                        text: level,
                        callbackData: `effort:set:${level}`,
                        style: level === (s.effort || 'medium') ? 'success' : 'primary'
                    }))
                ]
            })
        );
    }
    s.effort = arg;
    persist();
    return safeReply(ctx, `✅ Reasoning effort diset ke \`${esc(arg)}\``, {
        parse_mode: 'Markdown'
    });
});
bot.action(/^mode:set:(auto|plan|accept-edits)$/, async (ctx) => {
    const s = getSession(ctx.chat.id);
    s.mode = ctx.match[1];
    persist();
    try {
        await ctx.answerCbQuery(`Mode: ${s.mode}`);
    } catch {}
    const panel = noticePanel('✅ Mode Agent Diperbarui', `Mode agent diset ke ${s.mode}`);
    const msgId = ctx.callbackQuery?.message?.message_id;
    return msgId ? editRichPanel(ctx, msgId, panel) : replyRichPanel(ctx, panel);
});
bot.action(/^effort:set:(low|medium|high|xhigh|max)$/, async (ctx) => {
    const s = getSession(ctx.chat.id);
    s.effort = ctx.match[1];
    persist();
    try {
        await ctx.answerCbQuery(`Effort: ${s.effort}`);
    } catch {}
    const panel = noticePanel(
        '✅ Reasoning Effort Diperbarui',
        `Reasoning effort diset ke ${s.effort}`
    );
    const msgId = ctx.callbackQuery?.message?.message_id;
    return msgId ? editRichPanel(ctx, msgId, panel) : replyRichPanel(ctx, panel);
});
bot.command('agent', async (ctx) => {
    const uctx = getContext(ctx);
    const arg = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    const s = getSession(ctx.chat.id);
    if (arg === 'reset' || arg === 'default') {
        s.agent = null;
        persist();
        return safeReply(ctx, '✅ Agent di-reset ke default.');
    }
    if (arg) {
        s.agent = arg;
        persist();
        return safeReply(ctx, `✅ Agent aktif diset ke: \`${esc(arg)}\``, {
            parse_mode: 'Markdown'
        });
    }
    const r = await agy.listAgents(uctx);
    const info = r.ok
        ? r.raw.trim() || 'Tidak ada agent khusus yang terdaftar.'
        : r.error || 'Gagal mengambil agent.';
    return safeReply(
        ctx,
        `🤖 *Agents:*
Agent saat ini: \`${esc(s.agent || 'default')}\`

\`\`\`
${esc(info)}
\`\`\`

Untuk set: \`/agent <nama>\` atau \`/agent reset\``,
        {
            parse_mode: 'Markdown'
        }
    );
});
function renderPersonaMenu(ctx) {
    const s = getSession(ctx.chat.id);
    return richPanel(personaLib.buildPersonaMenuConfig(s.persona, escHtml));
}
bot.command(['persona', 'character', 'personality', 'prompt'], async (ctx) => {
    const arg = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    const s = getSession(ctx.chat.id);
    if (arg === 'reset' || arg === 'default') {
        s.persona = null;
        persist();
        return safeReply(ctx, '🔄 *Persona karakter telah di-reset ke default.*', {
            parse_mode: 'Markdown'
        });
    }
    if (arg) {
        s.persona = arg;
        persist();
        return safeReply(
            ctx,
            `✅ *Persona Karakter Berhasil Disimpan!*

_Prompt:_ "${esc(arg)}"

Mulai sekarang AI akan berbicara mengikuti gaya bahasa tersebut. Coba sapa AI di chat! ✨`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    return replyRichPanel(ctx, renderPersonaMenu(ctx));
});
bot.action(/persona:(cute|coder|minimal|tutor)/, async (ctx) => {
    const type = ctx.match[1];
    const preset = PERSONA_PRESETS[type];
    if (!preset) return;
    const s = getSession(ctx.chat.id);
    s.persona = preset.prompt;
    persist();
    const msgId = ctx.callbackQuery?.message?.message_id;
    const replyText = `✅ *Karakter Diubah ke: ${preset.title}*

_Prompt:_
"${preset.prompt}"

AI sekarang akan berbicara sesuai gaya ini! ✨`;
    if (msgId) {
        await safeEdit(ctx, msgId, replyText, {
            parse_mode: 'Markdown'
        });
    } else {
        await safeReply(ctx, replyText, {
            parse_mode: 'Markdown'
        });
    }
});
bot.action('persona:reset', async (ctx) => {
    const s = getSession(ctx.chat.id);
    s.persona = null;
    persist();
    const msgId = ctx.callbackQuery?.message?.message_id;
    if (msgId) {
        await safeEdit(ctx, msgId, '🔄 *Persona karakter telah di-reset ke default Antigravity.*', {
            parse_mode: 'Markdown'
        });
    } else {
        await safeReply(ctx, '🔄 *Persona karakter telah di-reset ke default Antigravity.*', {
            parse_mode: 'Markdown'
        });
    }
});
bot.action('persona:custom', async (ctx) => {
    const chatId = String(ctx.chat.id);
    chatSteps.set(chatId, 'awaiting_persona');
    const panel = richPanel({
        title: '✍️ Persona Custom',
        intro: 'Kirimkan <b>prompt karakter</b> yang kamu inginkan langsung di chat ini.',
        items: [
            'Contoh: <i>“Kamu adalah teman ngobrol yang perhatian, suka pakai kata hehe, dan sangat paham coding.”</i>',
            'Contoh: <i>“Gunakan bahasa gaul Jakarta santai (gue/lu) dan to-the-point.”</i>'
        ],
        body: 'AI akan berbicara mengikuti gaya bahasa tersebut setelah disimpan.',
        buttons: [cancelRow('cancel_step')]
    });
    const msgId = ctx.callbackQuery?.message?.message_id;
    if (msgId) {
        await editRichPanel(ctx, msgId, panel);
    } else {
        await replyRichPanel(ctx, panel);
    }
});
bot.action('cancel_step', async (ctx) => {
    const chatId = String(ctx.chat.id);
    chatSteps.delete(chatId);
    providerDrafts.delete(chatId);
    const panel = noticePanel('🛑 Dibatalkan', 'Pengaturan dibatalkan, tidak ada yang disimpan.');
    const msgId = ctx.callbackQuery?.message?.message_id;
    if (msgId) {
        await editRichPanel(ctx, msgId, panel);
    } else {
        await replyRichPanel(ctx, panel);
    }
});
function githubConnectedPanel(user) {
    return richPanel({
        title: '🐙 Akun GitHub Terhubung!',
        rows: [
            ['Username', `<code>@${escHtml(user?.login || 'ok')}</code>`],
            ['Nama', `<code>${escHtml(user?.name || '-')}</code>`],
            ['Email', `<code>${escHtml(user?.email || '-')}</code>`]
        ],
        body: 'Sekarang agent Antigravity dapat mengakses repositori, clone private repo, membuat commit, dan mengelola issue/PR. ✨',
        buttons: [[{ text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }]]
    });
}
function vercelConnectedPanel(username) {
    return richPanel({
        title: '▲ Akun Vercel Terhubung!',
        rows: [['Akun', `<code>${escHtml(username || '-')}</code>`]],
        body: 'Sekarang agent Antigravity dapat mendeploy aplikasi serverless, melihat projects, dan mengelola konfigurasi Vercel secara otomatis! 🚀',
        buttons: [[{ text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }]]
    });
}
function authErrorPanel(title, error) {
    return richPanel({
        title,
        intro: 'Terjadi kendala saat menghubungkan akun:',
        pre: String(error ?? '').slice(0, 1500),
        buttons: [[{ text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }]]
    });
}

bot.command(['githubauth', 'ghauth'], async (ctx) => {
    const uctx = getContext(ctx);
    const token = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    const chatId = String(ctx.chat.id);
    if (token) {
        try {
            await ctx.deleteMessage();
        } catch {}
        const wait = await replyRichPanel(ctx, noticePanel('⏳ Menghubungkan Akun GitHub…'));
        const res = await agy.loginGithub(uctx, token);
        if (!res.ok) {
            return editRichPanel(
                ctx,
                wait.message_id,
                authErrorPanel('⚠️ Gagal Menghubungkan GitHub', res.error)
            );
        }
        return editRichPanel(ctx, wait.message_id, githubConnectedPanel(res.user));
    }
    const current = await agy.checkGithubAuth(uctx);
    if (current.ok) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '🐙 Status GitHub: Terhubung',
                rows: [['Akun Aktif', `<code>@${escHtml(current.user?.login || 'ok')}</code>`]],
                body: 'Untuk mengganti token, ketik <code>/githubauth &lt;personal_access_token&gt;</code>'
            })
        );
    }
    chatSteps.set(chatId, 'awaiting_github_token');
    return replyRichPanel(
        ctx,
        richPanel({
            title: '🐙 Hubungkan Akun GitHub',
            intro: 'Kirimkan Personal Access Token (PAT) GitHub kamu:',
            items: [
                'Buat token di <a href="https://github.com/settings/tokens">github.com/settings/tokens</a>',
                'Pilih scope: <code>repo</code>, <code>read:org</code>, <code>workflow</code>, <code>gist</code>',
                'Salin token (misal <code>ghp_...</code>), lalu kirimkan langsung ke chat ini.'
            ],
            body: '<i>Pesan berisi token akan langsung dihapus bot demi keamanan.</i>',
            buttons: [cancelRow('cancel_step')]
        })
    );
});
bot.command(['vercelauth', 'vcauth'], async (ctx) => {
    const uctx = getContext(ctx);
    const token = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    const chatId = String(ctx.chat.id);
    if (token) {
        try {
            await ctx.deleteMessage();
        } catch {}
        const wait = await replyRichPanel(ctx, noticePanel('⏳ Menghubungkan Akun Vercel…'));
        const res = await agy.loginVercel(uctx, token);
        if (!res.ok) {
            return editRichPanel(
                ctx,
                wait.message_id,
                authErrorPanel('⚠️ Gagal Menghubungkan Vercel', res.error)
            );
        }
        return editRichPanel(ctx, wait.message_id, vercelConnectedPanel(res.username));
    }
    const current = await agy.checkVercelAuth(uctx);
    if (current.ok) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '▲ Status Vercel: Terhubung',
                rows: [['Akun Aktif', `<code>${escHtml(current.username || '-')}</code>`]],
                body: 'Untuk mengganti token, ketik <code>/vercelauth &lt;token_vercel&gt;</code>'
            })
        );
    }
    chatSteps.set(chatId, 'awaiting_vercel_token');
    return replyRichPanel(
        ctx,
        richPanel({
            title: '▲ Hubungkan Akun Vercel',
            intro: 'Kirimkan Vercel Access Token kamu:',
            items: [
                'Buat token di <a href="https://vercel.com/account/tokens">vercel.com/account/tokens</a>',
                'Salin token lalu kirimkan langsung ke chat ini.'
            ],
            body: '<i>Pesan berisi token akan langsung dihapus bot demi keamanan.</i>',
            buttons: [cancelRow('cancel_step')]
        })
    );
});
async function startNewSession(ctx) {
    const k = String(ctx.chat.id);
    const old = sessions[k] || {};
    sessions[k] = {
        history: [],
        model: old.model || DEFAULT_MODEL,
        mode: old.mode || DEFAULT_MODE,
        effort: old.effort || DEFAULT_EFFORT,
        agent: old.agent || null,
        persona: old.persona || null,
        conversationId: null,
        createdAt: Date.now()
    };
    persist();
    return safeReply(ctx, '🧹 Riwayat percakapan telah dibersihkan. Memulai sesi baru.');
}
bot.command(['new', 'clear', 'reset'], startNewSession);
async function sendSkillsPanel(ctx) {
    const uctx = getContext(ctx);
    const r = await agy.listSkills(uctx);
    if (!r.ok) return safeReply(ctx, `⚠️ Gagal membaca skills: ${esc(r.error)}`);
    const skillRows = String(r.raw || '')
        .split('\n')
        .map((line) => line.replace(/^\s*[•\-*]\s+/, '').trim())
        .filter(Boolean)
        .map((line) => {
            const separator = line.match(/^(.{1,80}?)\s+[—–-]\s+(.+)$/);
            return separator
                ? [`<code>${escHtml(separator[1].trim())}</code>`, escHtml(separator[2].trim())]
                : [`<code>${escHtml(line)}</code>`, '-'];
        });
    const menu = new RichHTML()
        .heading(2, `📚 Daftar Skills Antigravity (${r.count || skillRows.length})`)
        .divider()
        .table([['Skill', 'Deskripsi'], ...skillRows], {
            bordered: true,
            striped: true,
            hasHeader: true
        })
        .divider()
        .heading(3, '🛠 Kelola Skill')
        .table(
            [
                ['Command', 'Fungsi'],
                ['<code>/skill &lt;nama&gt;</code>', 'Lihat instruksi skill'],
                ['<code>/addskills &lt;link repo github&gt;</code>', 'Tambah skill baru'],
                ['<code>/rmskill &lt;nama&gt;</code>', 'Hapus skill']
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .buttonRow([
            {
                text: '⬅️ Kembali ke Menu',
                callbackData: 'act:back_menu',
                style: 'primary'
            }
        ])
        .footer('Powered by XvnSynC - t.me/luyatiem');
    return sendRichPanel(ctx, menu.build());
}
bot.command('skills', sendSkillsPanel);
bot.command('skill', async (ctx) => {
    const uctx = getContext(ctx);
    const name = (ctx.message.text || '').split(/\s+/)[1]?.trim();
    if (!name)
        return safeReply(
            ctx,
            `Gunakan: \`/skill <nama_skill>\`
Lihat daftar: /skills`,
            {
                parse_mode: 'Markdown'
            }
        );
    const r = await agy.getSkillDetail(uctx, name);
    if (!r.ok) return safeReply(ctx, `⚠️ ${esc(r.error)}`);
    return safeReply(
        ctx,
        `📄 *Skill: \`${esc(name)}\`*

\`\`\`markdown
${esc(r.content)}
\`\`\``,
        {
            parse_mode: 'Markdown'
        }
    );
});
async function handleAddSkill(ctx, skillArg) {
    const uctx = getContext(ctx);
    const arg =
        skillArg !== undefined
            ? skillArg
            : (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    const chatId = String(ctx.chat.id);
    if (!arg) {
        chatSteps.set(chatId, 'awaiting_skill_repo');
        return replyRichPanel(
            ctx,
            richPanel({
                title: '📦 Tambah Skill Baru dari GitHub',
                intro: 'Kirimkan <b>link repository GitHub</b> skill yang ingin kamu pasang.',
                items: [
                    'Contoh: <code>https://github.com/owner/nama-skill</code>',
                    'Atau cukup: <code>owner/nama-skill</code>'
                ],
                body: 'Skill dari repo tersebut akan diunduh dan dipasang otomatis.',
                buttons: [cancelRow('cancel_step')]
            })
        );
    }
    const waitMsg = await safeReply(ctx, `⏳ Mengunduh dan memasang skill dari \`${esc(arg)}\`…`, {
        parse_mode: 'Markdown'
    });
    const res = await agy.addSkillFromGit(uctx, arg);
    if (!res.ok) {
        return safeEdit(
            ctx,
            waitMsg.message_id,
            `⚠️ Gagal menambahkan skill:
\`${esc(res.error)}\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    const list = res.installed
        .map((s) => `• \`${esc(s.name)}\` — ${esc(s.title || s.name)}`)
        .join('\n');
    return safeEdit(
        ctx,
        waitMsg.message_id,
        `✅ *Skill Berhasil Ditambahkan!*

Sumber: \`${esc(res.url)}\`
Skill terpasang:
${list}

Gunakan \`/skill <nama>\` untuk membaca instruksi, atau \`/skills\` untuk melihat semua skill. ✨`,
        {
            parse_mode: 'Markdown'
        }
    );
}
bot.command(['addskills', 'addskill'], async (ctx) => handleAddSkill(ctx));
async function handleRemoveSkill(ctx, skillName) {
    const uctx = getContext(ctx);
    const name =
        skillName !== undefined ? skillName : (ctx.message.text || '').split(/\s+/)[1]?.trim();
    if (!name)
        return safeReply(
            ctx,
            `Gunakan: \`/rmskill <nama_skill>\`
Lihat daftar: /skills`,
            {
                parse_mode: 'Markdown'
            }
        );
    const res = await agy.removeSkill(uctx, name);
    if (!res.ok)
        return safeReply(ctx, `⚠️ Skill \`${esc(name)}\` tidak ditemukan.`, {
            parse_mode: 'Markdown'
        });
    return safeReply(ctx, `🗑 Skill \`${esc(name)}\` berhasil dihapus.`, {
        parse_mode: 'Markdown'
    });
}
bot.command(['rmskill', 'delskill'], async (ctx) => handleRemoveSkill(ctx));
bot.command('plugin', async (ctx) => {
    const uctx = getContext(ctx);
    const parts = (ctx.message.text || '').split(/\s+/).slice(1);
    const sub = (parts[0] || 'list').toLowerCase();
    if (sub === 'list' || sub === 'ls') {
        const r = await agy.listPlugins(uctx);
        const rows = String(r.raw || r.error || 'Tidak ada plugin.')
            .split('\n')
            .map((line) => line.replace(/^\s*[•\-*]\s+/, '').trim())
            .filter(Boolean)
            .map((line) => {
                const separator = line.match(/^(.{1,80}?)\s+[—–-]\s+(.+)$/);
                return separator
                    ? [`<code>${escHtml(separator[1].trim())}</code>`, escHtml(separator[2].trim())]
                    : [escHtml(line), '-'];
            });
        const menu = new RichHTML()
            .heading(2, '🔌 Plugins Terpasang')
            .divider()
            .table([['Nama', 'Keterangan'], ...rows], {
                bordered: true,
                striped: true,
                hasHeader: true
            })
            .buttonRow([
                {
                    text: '⬅️ Kembali ke Menu',
                    callbackData: 'act:back_menu',
                    style: 'primary'
                }
            ])
            .footer('Powered by XvnSynC - t.me/luyatiem');
        return sendRichPanel(ctx, menu.build());
    }
    if (sub === 'install') {
        const target = parts[1];
        if (!target)
            return safeReply(ctx, 'Gunakan: `/plugin install <target|git_url>`', {
                parse_mode: 'Markdown'
            });
        const wait = await safeReply(ctx, `⏳ Memasang plugin \`${esc(target)}\`…`);
        const res = await agy.pluginInstall(uctx, target);
        return safeEdit(
            ctx,
            wait.message_id,
            `🔌 *Hasil Install Plugin:*
\`\`\`
${esc(res.output || (res.ok ? 'Sukses' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'uninstall' || sub === 'remove') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/plugin uninstall <nama_plugin>`', {
                parse_mode: 'Markdown'
            });
        const wait = await safeReply(ctx, `⏳ Menghapus plugin \`${esc(name)}\`…`);
        const res = await agy.pluginUninstall(uctx, name);
        return safeEdit(
            ctx,
            wait.message_id,
            `🗑 *Hasil Hapus Plugin:*
\`\`\`
${esc(res.output || (res.ok ? 'Sukses' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'enable') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/plugin enable <nama_plugin>`', {
                parse_mode: 'Markdown'
            });
        const res = await agy.pluginEnable(uctx, name);
        return safeReply(
            ctx,
            `\`\`\`
${esc(res.output || (res.ok ? 'Aktif' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'disable') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/plugin disable <nama_plugin>`', {
                parse_mode: 'Markdown'
            });
        const res = await agy.pluginDisable(uctx, name);
        return safeReply(
            ctx,
            `\`\`\`
${esc(res.output || (res.ok ? 'Nonaktif' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    return safeReply(
        ctx,
        'Format: `/plugin list` | `/plugin install <target>` | `/plugin uninstall <nama>` | `/plugin enable <nama>` | `/plugin disable <nama>`',
        {
            parse_mode: 'Markdown'
        }
    );
});
bot.command('mcp', async (ctx) => {
    const uctx = getContext(ctx);
    const parts = (ctx.message.text || '').split(/\s+/).slice(1);
    const sub = (parts[0] || 'list').toLowerCase();
    if (sub === 'list' || sub === 'ls') {
        const r = await agy.listMcp(uctx);
        const rows = String(r.raw || r.error || 'Tidak ada MCP server.')
            .split('\n')
            .map((line) => line.replace(/^\s*[•\-*]\s+/, '').trim())
            .filter(Boolean)
            .map((line) => {
                const separator = line.match(/^(.{1,80}?)\s+[—–-]\s+(.+)$/);
                return separator
                    ? [`<code>${escHtml(separator[1].trim())}</code>`, escHtml(separator[2].trim())]
                    : [escHtml(line), '-'];
            });
        const menu = new RichHTML()
            .heading(2, '🌐 MCP Servers')
            .divider()
            .table([['Nama', 'Keterangan'], ...rows], {
                bordered: true,
                striped: true,
                hasHeader: true
            })
            .buttonRow([
                {
                    text: '⬅️ Kembali ke Menu',
                    callbackData: 'act:back_menu',
                    style: 'primary'
                }
            ])
            .footer('Powered by XvnSynC - t.me/luyatiem');
        return sendRichPanel(ctx, menu.build());
    }
    if (sub === 'add') {
        const name = parts[1];
        const cmdOrUrl = parts[2];
        const restArgs = parts.slice(3);
        if (!name || !cmdOrUrl) {
            return safeReply(
                ctx,
                `Gunakan:
\`/mcp add <nama> <commandOrUrl> [args...]\`

Contoh:
\`/mcp add fs npx -y @modelcontextprotocol/server-filesystem /tmp\``,
                {
                    parse_mode: 'Markdown'
                }
            );
        }
        const wait = await safeReply(ctx, `⏳ Menambahkan MCP server \`${esc(name)}\`…`);
        const res = await agy.mcpAdd(uctx, name, cmdOrUrl, restArgs);
        return safeEdit(
            ctx,
            wait.message_id,
            `🌐 *Hasil MCP Add:*
\`\`\`
${esc(res.output || (res.ok ? 'Sukses' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'remove' || sub === 'rm') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/mcp remove <nama_server>`', {
                parse_mode: 'Markdown'
            });
        const wait = await safeReply(ctx, `⏳ Menghapus MCP server \`${esc(name)}\`…`);
        const res = await agy.mcpRemove(uctx, name);
        return safeEdit(
            ctx,
            wait.message_id,
            `🌐 *Hasil MCP Remove:*
\`\`\`
${esc(res.output || (res.ok ? 'Sukses' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'enable') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/mcp enable <nama_server>`', {
                parse_mode: 'Markdown'
            });
        const res = await agy.mcpEnable(uctx, name);
        return safeReply(
            ctx,
            `\`\`\`
${esc(res.output || (res.ok ? 'Aktif' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    if (sub === 'disable') {
        const name = parts[1];
        if (!name)
            return safeReply(ctx, 'Gunakan: `/mcp disable <nama_server>`', {
                parse_mode: 'Markdown'
            });
        const res = await agy.mcpDisable(uctx, name);
        return safeReply(
            ctx,
            `\`\`\`
${esc(res.output || (res.ok ? 'Nonaktif' : 'Gagal'))}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    return safeReply(
        ctx,
        `Format:
• \`/mcp list\`
• \`/mcp add <nama> <commandOrUrl> [args...]\`
• \`/mcp remove <nama>\``,
        {
            parse_mode: 'Markdown'
        }
    );
});
function sendFilesPanel(ctx, dir, files, limit) {
    const rows = files
        .slice(0, limit)
        .map((file) => [
            `${file.isDir ? '📁' : '📄'} <code>${escHtml(file.name)}</code>`,
            file.isDir ? 'Folder' : humanSize(file.size)
        ]);
    const menu = new RichHTML()
        .heading(2, '📁 Workspace')
        .paragraph(`<code>${escHtml(dir)}</code>`)
        .paragraph(`${files.length} berkas`)
        .divider()
        .table([['Nama', 'Ukuran'], ...rows], {
            bordered: true,
            striped: true,
            hasHeader: true
        });
    if (files.length > limit) {
        menu.paragraph(`… dan ${files.length - limit} berkas lainnya.`);
    }
    menu.divider()
        .table(
            [
                ['Command', 'Fungsi'],
                ['<code>/get &lt;nama&gt;</code>', 'Unduh berkas'],
                ['<code>/cat &lt;nama&gt;</code>', 'Baca berkas teks']
            ],
            {
                bordered: true,
                striped: true,
                hasHeader: true
            }
        )
        .buttonRow([
            {
                text: '⬅️ Kembali ke Menu',
                callbackData: 'act:back_menu',
                style: 'primary'
            }
        ])
        .footer('Powered by XvnSynC - t.me/luyatiem');
    return sendRichPanel(ctx, menu.build());
}
async function sendWorkspaceFiles(ctx) {
    const dir = wsDir(ctx.chat.id);
    const files = listFiles(dir);
    if (!files.length)
        return safeReply(
            ctx,
            `📁 Workspace masih kosong.
\`${esc(dir)}\``,
            {
                parse_mode: 'Markdown'
            }
        );
    return sendFilesPanel(ctx, dir, files, 25);
}
bot.command(['files', 'ls', 'workspace'], sendWorkspaceFiles);
bot.command(['get', 'send', 'download'], async (ctx) => {
    const arg = (ctx.message.text || '')
        .split(/\s+/)
        .slice(1)
        .join(' ')
        .trim()
        .replace(/^["']|["']$/g, '');
    if (!arg)
        return safeReply(
            ctx,
            `Gunakan: \`/get <nama file>\`
Lihat berkas: /files`,
            {
                parse_mode: 'Markdown'
            }
        );
    const dir = wsDir(ctx.chat.id);
    const target = path.resolve(dir, arg);
    if (!target.startsWith(dir + path.sep) && target !== dir)
        return safeReply(ctx, '⛔ Path tidak valid.');
    try {
        const st = fs.statSync(target);
        if (st.isDirectory()) return safeReply(ctx, '⛔ Itu folder, bukan file.');
        if (st.size > 45 * 1024 * 1024)
            return safeReply(
                ctx,
                `⛔ Berkas terlalu besar (${humanSize(st.size)}), batas pengiriman Telegram ~50MB.`
            );
    } catch {
        return safeReply(
            ctx,
            `⛔ Berkas tidak ditemukan: \`${esc(arg)}\`
Periksa di /files`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    try {
        await ctx.replyWithDocument(
            {
                source: target,
                filename: path.basename(target)
            },
            {
                caption: `📄 ${path.basename(target)} (${humanSize(fs.statSync(target).size)})`
            }
        );
    } catch (e) {
        await safeReply(ctx, `⚠️ Gagal kirim file: ${esc(String(e).slice(0, 600))}`);
    }
});
bot.command('cat', async (ctx) => {
    const arg = (ctx.message.text || '')
        .split(/\s+/)
        .slice(1)
        .join(' ')
        .trim()
        .replace(/^["']|["']$/g, '');
    if (!arg)
        return safeReply(ctx, 'Gunakan: `/cat <nama file>` (khusus teks)', {
            parse_mode: 'Markdown'
        });
    const dir = wsDir(ctx.chat.id);
    const target = path.resolve(dir, arg);
    if (!target.startsWith(dir + path.sep) && target !== dir)
        return safeReply(ctx, '⛔ Path tidak valid.');
    try {
        const st = fs.statSync(target);
        if (st.size > 1024 * 1024)
            return safeReply(
                ctx,
                `⛔ Berkas ${humanSize(st.size)} terlalu besar untuk /cat, gunakan /get untuk unduh.`
            );
        const txt = fs.readFileSync(target, 'utf8').slice(0, 3500);
        return safeReply(
            ctx,
            `📄 \`${esc(arg)}\`:
\`\`\`
${esc(txt)}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    } catch (e) {
        return safeReply(ctx, `⚠️ ${esc(String(e).slice(0, 600))}`);
    }
});
bot.command('rm', async (ctx) => {
    const arg = (ctx.message.text || '')
        .split(/\s+/)
        .slice(1)
        .join(' ')
        .trim()
        .replace(/^["']|["']$/g, '');
    if (!arg)
        return safeReply(ctx, 'Gunakan: `/rm <nama file>`', {
            parse_mode: 'Markdown'
        });
    const dir = wsDir(ctx.chat.id);
    const target = path.resolve(dir, arg);
    if (!target.startsWith(dir + path.sep)) return safeReply(ctx, '⛔ Path tidak valid.');
    try {
        fs.rmSync(target, {
            recursive: true,
            force: true
        });
        return safeReply(ctx, `🗑 Berkas dihapus: \`${esc(arg)}\``, {
            parse_mode: 'Markdown'
        });
    } catch (e) {
        return safeReply(ctx, `⚠️ Gagal menghapus: ${esc(String(e).slice(0, 600))}`);
    }
});
bot.command('cancel', async (ctx) => {
    const chatId = String(ctx.chat.id);
    let didCancel = false;
    if (activeProcesses.has(chatId)) {
        const proc = activeProcesses.get(chatId);
        try {
            proc.cancel();
        } catch {}
        activeProcesses.delete(chatId);
        busy.delete(chatId);
        didCancel = true;
    }
    if (pendingLogins.has(chatId)) {
        const pLogin = pendingLogins.get(chatId);
        clearTimeout(pLogin._codeTimer);
        try {
            pLogin.kill();
        } catch {}
        pendingLogins.delete(chatId);
        didCancel = true;
    }
    if (chatSteps.has(chatId)) {
        chatSteps.delete(chatId);
        providerDrafts.delete(chatId);
        didCancel = true;
    }
    if (didCancel) {
        return safeReply(ctx, '🛑 *Proses berhasil dibatalkan.*', {
            parse_mode: 'Markdown'
        });
    }
    return safeReply(ctx, 'ℹ️ Tidak ada proses yang sedang berjalan.');
});
bot.action('cancel_proc', async (ctx) => {
    const chatId = String(ctx.chat.id);
    if (activeProcesses.has(chatId)) {
        const proc = activeProcesses.get(chatId);
        try {
            proc.cancel();
        } catch {}
        activeProcesses.delete(chatId);
        busy.delete(chatId);
        const msgId = ctx.callbackQuery?.message?.message_id;
        if (msgId) {
            await safeEdit(ctx, msgId, '🛑 *Proses dibatalkan oleh pengguna.*', {
                parse_mode: 'Markdown'
            });
        } else {
            await safeReply(ctx, '🛑 *Proses dibatalkan.*', {
                parse_mode: 'Markdown'
            });
        }
        return;
    }
    if (pendingLogins.has(chatId)) {
        const pLogin = pendingLogins.get(chatId);
        clearTimeout(pLogin._codeTimer);
        try {
            pLogin.kill();
        } catch {}
        pendingLogins.delete(chatId);
        const msgId = ctx.callbackQuery?.message?.message_id;
        if (msgId) {
            await safeEdit(ctx, msgId, '🛑 *Sesi login dibatalkan.*', {
                parse_mode: 'Markdown'
            });
        } else {
            await safeReply(ctx, '🛑 *Sesi login dibatalkan.*', {
                parse_mode: 'Markdown'
            });
        }
        return;
    }
    return safeReply(ctx, 'ℹ️ Proses sudah selesai atau tidak ada yang aktif.');
});
bot.action('act:accept', async (ctx) => {
    await safeReply(ctx, '✅ *Melanjutkan / Menerima rekomendasi…*', {
        parse_mode: 'Markdown'
    });
    return handleAgyRequest(ctx, 'Ya, saya setuju. Lanjutkan dan jalankan perubahannya.');
});
bot.action('act:reject', async (ctx) => {
    return safeReply(ctx, '❌ *Aksi dibatalkan.*', {
        parse_mode: 'Markdown'
    });
});
bot.action('act:files', async (ctx) => {
    const dir = wsDir(ctx.chat.id);
    const files = listFiles(dir);
    if (!files.length)
        return safeReply(
            ctx,
            `📁 Workspace masih kosong.
\`${esc(dir)}\``,
            {
                parse_mode: 'Markdown'
            }
        );
    return sendFilesPanel(ctx, dir, files, 15);
});
bot.action('act:new', async (ctx) => {
    const k = String(ctx.chat.id);
    const old = sessions[k] || {};
    sessions[k] = {
        history: [],
        model: old.model || DEFAULT_MODEL,
        mode: old.mode || DEFAULT_MODE,
        effort: old.effort || DEFAULT_EFFORT,
        agent: old.agent || null,
        conversationId: null,
        createdAt: Date.now()
    };
    persist();
    return safeReply(ctx, '🧹 Riwayat percakapan telah dibersihkan. Memulai sesi baru.');
});
async function sendOwnerPanel(ctx) {
    if (!isOwner(ctx)) {
        return replyRichPanel(ctx, noticePanel('⛔ Panel Owner', 'Panel ini khusus untuk Owner.'));
    }
    const isPub = getIsPublic();
    const allUsers = users.getAllUserIds();
    const accList = accounts.listAccounts(getContext(ctx));
    const activeAcc = accounts.getActiveAccount(getContext(ctx));
    const panel = richPanel({
        title: `👑 Panel Owner ${escHtml(BOT_NAME)}`,
        rows: [
            ['Nama Bot', `<code>${escHtml(BOT_NAME)}</code>`],
            ['Watermark Chat', `<code>${escHtml(CHAT_WATERMARK || '(Nonaktif)')}</code>`],
            [
                'Mode Akses Bot',
                isPub
                    ? '🟢 <b>PUBLIC</b> (Semua pengguna bisa akses)'
                    : '🔴 <b>PRIVATE</b> (Hanya ALLOWED_USERS)'
            ],
            ['Total Pengguna Terdaftar', `<code>${allUsers.length} user</code>`],
            [
                'Akun Antigravity',
                `<code>${escHtml(activeAcc?.email || 'Belum ada')}</code> (${accList.length} akun)`
            ],
            ['Model Global', `<code>${escHtml(providers.getActivePublic().model)}</code>`],
            ['Owner ID', `<code>${escHtml(OWNER_ID)}</code>`]
        ],
        body: 'Pilih pengaturan di bawah untuk mengubah mode atau broadcast ke semua user:',
        buttons: [
            [
                isPub
                    ? {
                          text: '🔴 Matikan Public (Private Mode)',
                          callbackData: 'owner:set_public:no',
                          style: 'danger'
                      }
                    : {
                          text: '🟢 Hidupkan Public (Semua Akses)',
                          callbackData: 'owner:set_public:yes',
                          style: 'success'
                      }
            ],
            [
                { text: '🔌 AI Provider', callbackData: 'owner:providers', style: 'primary' },
                { text: '📢 Broadcast', callbackData: 'owner:broadcast', style: 'primary' }
            ],
            [{ text: '🔙 Kembali ke Menu', callbackData: 'act:back_menu', style: 'danger' }]
        ]
    });
    if (ctx.callbackQuery?.message?.message_id) {
        return editRichPanel(ctx, ctx.callbackQuery.message.message_id, panel);
    }
    return replyRichPanel(ctx, panel);
}
async function executeBroadcast(ctx, messageOrText, opts = {}) {
    if (!isOwner(ctx)) return safeReply(ctx, '⛔ Hanya owner yang dapat melakukan broadcast.');
    const allUserIds = [...new Set([...users.getAllUserIds(), ...ALLOWED])].filter(Boolean);
    if (!allUserIds.length) {
        return safeReply(ctx, '⚠️ Tidak ada pengguna terdaftar untuk menerima broadcast.');
    }
    const raw = (messageOrText || '').trim();
    const broadcastBody = raw || 'Broadcast dari Creator';
    const broadcastBodyPlain = broadcastBody;
    const waitMsg = await replyRichPanel(
        ctx,
        richPanel({
            title: '📢 Broadcast',
            intro: 'Memulai broadcast ke semua pengguna…',
            rows: [['Total Sasaran', `<code>${allUserIds.length} user</code>`]]
        })
    );
    let success = 0;
    let failed = 0;
    for (const uid of allUserIds) {
        try {
            if (opts.photoId) {
                await ctx.telegram
                    .sendPhoto(uid, opts.photoId, {
                        caption: broadcastBody.slice(0, 1020),
                        parse_mode: 'Markdown'
                    })
                    .catch(async () => {
                        await ctx.telegram.sendPhoto(uid, opts.photoId, {
                            caption: broadcastBodyPlain.slice(0, 1020)
                        });
                    });
            } else {
                const broadcastPanel = richPanel({
                    title: '📢 Broadcast dari Creator',
                    body: escHtml(broadcastBody)
                });
                await ctx.telegram.sendRichMessage(uid, broadcastPanel.build()).catch(async () => {
                    await ctx.telegram.sendMessage(uid, broadcastBodyPlain);
                });
            }
            success++;
        } catch (err) {
            failed++;
        }
        await new Promise((r) => setTimeout(r, 40));
    }
    return editRichPanel(
        ctx,
        waitMsg.message_id,
        richPanel({
            title: '✅ Broadcast Selesai Dikirim!',
            rows: [
                ['Berhasil Terkirim', `<code>${success} user</code>`],
                ['Gagal / Ditolak / Diblokir', `<code>${failed} user</code>`],
                ['Total Sasaran', `<code>${allUserIds.length} user</code>`]
            ],
            buttons: [[{ text: '👑 Panel Owner', callbackData: 'act:owner', style: 'primary' }]]
        })
    );
}
bot.command('owner', sendOwnerPanel);
async function sendBackup(ctx) {
    if (!isOwner(ctx)) return safeReply(ctx, '⛔ Perintah ini khusus untuk Owner.');

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const zipName = `agy-bot-backup-${stamp}.zip`;
    const zipPath = path.join(os.tmpdir(), zipName);

    await replyRichPanel(
        ctx,
        richPanel({
            title: '🗄️ Membuat Backup',
            intro: 'Sedang membuat file zip backup script, tunggu sebentar...'
        })
    );

    const excludes = [
        'node_modules/*',
        '.git/*',
        'data/*',
        'workspace/*',
        '.env',
        '*.log',
        '*.zip'
    ];
    const args = ['-r', zipPath, '.', '-x', ...excludes];

    const result = await new Promise((resolvePromise) => {
        const child = spawn('zip', args, { cwd: __dirname });
        let stderr = '';

        child.stderr.on('data', (chunk) => {
            stderr += chunk;
        });
        child.on('error', (error) => resolvePromise({ ok: false, error: error.message }));
        child.on('close', (code) => resolvePromise({ ok: code === 0, error: stderr.trim() }));
    });

    if (!result.ok || !fs.existsSync(zipPath)) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '❌ Backup Gagal',
                intro: 'Gagal membuat file zip backup. Pastikan perintah <code>zip</code> terpasang di server.',
                pre: result.error || 'zip tidak ditemukan'
            })
        );
    }

    const size = fs.statSync(zipPath).size;
    const sizeLabel =
        size >= 1024 * 1024
            ? `${(size / 1024 / 1024).toFixed(2)} MB`
            : `${(size / 1024).toFixed(1)} KB`;

    try {
        await ctx.telegram.sendDocument(OWNER_ID, {
            source: zipPath,
            filename: zipName
        });
    } finally {
        fs.rmSync(zipPath, { force: true });
    }

    return replyRichPanel(
        ctx,
        richPanel({
            title: '✅ Backup Terkirim',
            rows: [
                ['File', `<code>${zipName}</code>`],
                ['Ukuran', sizeLabel],
                ['Dikecualikan', 'node_modules, .git, data, workspace, .env, log, zip']
            ],
            buttons: [[{ text: '👑 Panel Owner', callbackData: 'act:owner', style: 'primary' }]]
        })
    );
}
bot.command('backup', sendBackup);
bot.command('broadcast', async (ctx) => {
    if (!isOwner(ctx)) return safeReply(ctx, '⛔ Perintah ini khusus untuk Owner.');
    const text = ctx.message.text.replace(/^\/broadcast(@\w+)?\s*/i, '').trim();
    if (!text) {
        chatSteps.set(String(ctx.chat.id), 'awaiting_broadcast');
        return replyRichPanel(
            ctx,
            richPanel({
                title: '📢 Kirim Pesan Broadcast',
                intro: 'Silakan kirimkan teks atau media yang ingin di-broadcast ke semua pengguna bot.',
                body: 'Kirim teks atau media-nya sekarang, atau tekan tombol Batal.',
                buttons: [cancelRow('cancel_step')]
            })
        );
    }
    return executeBroadcast(ctx, text);
});
bot.action('act:owner', sendOwnerPanel);
function flattenAllProviderModels() {
    const combined = [];
    for (const item of providers.listProviders()) {
        for (const model of item.models) {
            combined.push({
                providerId: item.id,
                providerName: item.name,
                model
            });
        }
    }
    return combined;
}
async function sendProviderPanel(ctx) {
    const active = providers.getActivePublic();
    const list = providers.listProviders();
    const builder = richPanel({
        title: '🔌 AI Provider Manager',
        rows: [
            ['Global Provider', escHtml(active.providerName)],
            ...(active.type === 'custom'
                ? [['Format API', providerFormatLabel(active.apiFormat)]]
                : []),
            ['Global Model', `<code>${escHtml(active.model)}</code>`],
            ['Saved Providers', `<code>${list.length} provider</code>`]
        ],
        footerText: ''
    });
    if (list.length) {
        builder.divider();
        builder.heading(3, `📋 Saved Providers (${list.length})`);
        builder.table(
            [
                ['No', 'Provider', 'ID', 'Format', 'Model'],
                ...list.map((item, index) => [
                    String(index + 1),
                    `<b>${escHtml(item.name)}</b>`,
                    `<code>${escHtml(item.id)}</code>`,
                    providerFormatLabel(item.apiFormat),
                    `${item.models.length} model`
                ])
            ],
            { bordered: true, striped: true, hasHeader: true }
        );
    } else {
        builder.paragraph('Belum ada custom provider.');
    }
    builder.paragraph(
        '<i>Semua pengguna mengikuti model global pilihan owner. API Key tidak ditampilkan.</i>'
    );
    builder.buttonRow([
        { text: '➕ Add Provider', callbackData: 'provider:add', style: 'success' },
        { text: '📋 Provider List', callbackData: 'provider:list', style: 'primary' }
    ]);
    builder.buttonRow([
        { text: '📜 Semua Model', callbackData: 'provider:allmodels:1', style: 'primary' },
        { text: '🧪 Test Active', callbackData: 'provider:test', style: 'primary' }
    ]);
    builder.buttonRow([
        { text: '🔄 Refresh Models', callbackData: 'provider:refresh_active', style: 'primary' },
        { text: '⚙️ AGY Native', callbackData: 'provider:native', style: 'primary' }
    ]);
    builder.buttonRow([{ text: '✖ Close', callbackData: 'provider:close', style: 'danger' }]);
    appendPanelFooter(builder);
    return replyRichPanel(ctx, builder);
}
bot.action('owner:providers', async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    return sendProviderPanel(ctx);
});
bot.action('provider:add', async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    return startProviderAdd(ctx);
});
bot.action(/^provider:format:(openai|anthropic)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    return continueProviderAdd(ctx, ctx.match[1]);
});
bot.action('provider:cancel_add', async (ctx) => {
    if (!isOwner(ctx)) return;
    chatSteps.delete(String(ctx.chat.id));
    providerDrafts.delete(String(ctx.chat.id));
    try {
        await ctx.answerCbQuery('Dibatalkan');
    } catch {}
    return replyRichPanel(
        ctx,
        richPanel({
            title: '🛑 Penambahan Provider Dibatalkan',
            intro: 'Tidak ada provider baru yang disimpan.',
            buttons: [
                [
                    { text: '🔌 AI Provider', callbackData: 'owner:providers', style: 'primary' },
                    { text: '⬅️ Kembali ke Menu', callbackData: 'act:back_menu', style: 'primary' }
                ]
            ]
        })
    );
});
bot.action('provider:list', async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    const items = providers.listProviders();
    if (!items.length) return safeReply(ctx, 'Belum ada provider tersimpan.');
    const rows = gridRows(
        items.map((item) => ({
            ...callbackButton(
                `${item.name} (${item.models.length})`,
                `provider:detail:${item.id}:1`
            ),
            style: 'primary'
        }))
    );
    rows.push([
        {
            ...callbackButton('⬅️ Back', 'owner:providers'),
            style: 'danger'
        }
    ]);
    return replyRichPanel(
        ctx,
        richPanel({
            title: `📋 Saved Providers (${items.length})`,
            intro: 'Pilih provider untuk melihat model dan pengaturan.',
            rows: items.map((item) => [
                escHtml(item.name),
                `<code>${escHtml(item.id)}</code> · ${providerFormatLabel(item.apiFormat)} · ${item.models.length} model`
            ]),
            buttons: rows
        })
    );
});
bot.action(/^provider:detail:([a-zA-Z0-9_-]+)(?::(\d+))?$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    const item = providers.listProviders().find((entry) => entry.id === ctx.match[1]);
    if (!item) return safeReply(ctx, 'Provider tidak ditemukan.');
    const indexed = item.models.map((model, index) => ({
        model,
        index
    }));
    const { items, page, totalPages } = paginateList(indexed, ctx.match[2]);
    const rows = gridRows(
        items.map(({ model, index }) => ({
            ...callbackButton(model.slice(0, 48), `provider:choose:${item.id}:${index}`),
            style: 'primary'
        }))
    );
    const nav = paginationRow((p) => `provider:detail:${item.id}:${p}`, page, totalPages);
    if (nav.length) rows.push(nav);
    rows.push(
        ...gridRows([
            {
                ...callbackButton('📜 Lihat Semua Model', `provider:models:${item.id}:1`),
                style: 'primary'
            },
            {
                ...callbackButton('🔄 Refresh Models', `provider:refresh:${item.id}`),
                style: 'primary'
            },
            {
                ...callbackButton('➕ Tambah Model (Bulk)', `provider:addmodels:${item.id}`),
                style: 'success'
            },
            {
                ...callbackButton('🗑 Remove Provider', `provider:remove:${item.id}`),
                style: 'danger'
            },
            {
                ...callbackButton('⬅️ Back', 'provider:list'),
                style: 'danger'
            }
        ])
    );
    return replyRichPanel(
        ctx,
        richPanel({
            title: `🔌 ${escHtml(item.name)}`,
            rows: [
                ['ID', `<code>${escHtml(item.id)}</code>`],
                ['Format API', providerFormatLabel(item.apiFormat)],
                ['Base URL', `<code>${escHtml(item.baseURL)}</code>`],
                ['Models', `<code>${item.models.length} model</code>`],
                ['Halaman', `<code>${page}/${totalPages}</code>`]
            ],
            body: 'Pilih model untuk menjadikannya model global:',
            buttons: rows
        })
    );
});
bot.action(/^provider:addmodels:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    return startBulkModels(ctx, ctx.match[1]);
});
bot.action(/^provider:models:([a-zA-Z0-9_-]+):(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    const item = providers.listProviders().find((entry) => entry.id === ctx.match[1]);
    if (!item) return safeReply(ctx, 'Provider tidak ditemukan.');
    if (!item.models.length) {
        return safeReply(
            ctx,
            `Provider <b>${escHtml(item.name)}</b> belum punya model tersimpan. Gunakan Refresh Models dahulu.`,
            {
                parse_mode: 'HTML'
            }
        );
    }
    const { items, page, totalPages, total } = paginateList(item.models, ctx.match[2]);
    const rowsText = items.map(
        (model, i) => `${(page - 1) * MODELS_PAGE_SIZE + i + 1}. <code>${escHtml(model)}</code>`
    );
    const nav = paginationRow((p) => `provider:models:${item.id}:${p}`, page, totalPages);
    const keyboard = [];
    if (nav.length) keyboard.push(nav);
    keyboard.push([
        {
            ...callbackButton('⬅️ Back', `provider:detail:${item.id}:1`),
            style: 'danger'
        }
    ]);
    const builder = richPanel({
        title: `📜 Semua Model — ${escHtml(item.name)} (${total})`,
        rows: [['Halaman', `<code>${page}/${totalPages}</code>`]],
        footerText: ''
    });
    builder.table(
        [
            ['No', 'Model'],
            ...items.map((model, i) => [
                String((page - 1) * MODELS_PAGE_SIZE + i + 1),
                `<code>${escHtml(model)}</code>`
            ])
        ],
        { bordered: true, striped: true, hasHeader: true }
    );
    for (const row of keyboard) builder.buttonRow(toRichButtons(row));
    appendPanelFooter(builder);
    return replyRichPanel(ctx, builder);
});
bot.action(/^provider:allmodels:(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    const combined = flattenAllProviderModels();
    if (!combined.length) {
        return safeReply(
            ctx,
            'Belum ada model tersimpan dari provider manapun. Tambah provider lalu Refresh Models dahulu.',
            {
                ...richKeyboard([
                    [
                        {
                            ...callbackButton('⬅️ Back', 'owner:providers'),
                            style: 'danger'
                        }
                    ]
                ])
            }
        );
    }
    const { items, page, totalPages, total } = paginateList(combined, ctx.match[1]);
    const rowsText = items.map((entry, i) => {
        const num = (page - 1) * MODELS_PAGE_SIZE + i + 1;
        return `${num}. <b>${escHtml(entry.providerName)}</b> · <code>${escHtml(entry.model)}</code>`;
    });
    const nav = paginationRow((p) => `provider:allmodels:${p}`, page, totalPages);
    const keyboard = [];
    if (nav.length) keyboard.push(nav);
    keyboard.push([
        {
            ...callbackButton('⬅️ Back', 'owner:providers'),
            style: 'danger'
        }
    ]);
    const builder = richPanel({
        title: `📜 Semua Model — Semua Provider (${total})`,
        rows: [['Halaman', `<code>${page}/${totalPages}</code>`]],
        footerText: ''
    });
    builder.table(
        [
            ['No', 'Provider', 'Model'],
            ...items.map((entry, i) => [
                String((page - 1) * MODELS_PAGE_SIZE + i + 1),
                `<b>${escHtml(entry.providerName)}</b>`,
                `<code>${escHtml(entry.model)}</code>`
            ])
        ],
        { bordered: true, striped: true, hasHeader: true }
    );
    for (const row of keyboard) builder.buttonRow(toRichButtons(row));
    appendPanelFooter(builder);
    return replyRichPanel(ctx, builder);
});
bot.action(/^provider:choose:([a-zA-Z0-9_-]+):(\d+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        const item = providers.listProviders().find((entry) => entry.id === ctx.match[1]);
        const model = item?.models[Number(ctx.match[2])];
        if (!model) throw new Error('Model tidak ditemukan. Refresh daftar model lalu coba lagi.');
        const selected = providers.setActiveCustom(ctx.match[1], model);
        try {
            await ctx.answerCbQuery('Global model updated');
        } catch {}
        return replyRichPanel(
            ctx,
            richPanel({
                title: '✅ Model Global Diubah',
                rows: [
                    ['Provider', `<b>${escHtml(selected.providerName)}</b>`],
                    ['Format API', providerFormatLabel(selected.apiFormat)],
                    ['Model', `<code>${escHtml(selected.model)}</code>`]
                ],
                buttons: [
                    [
                        {
                            text: '📋 Provider List',
                            callbackData: 'provider:list',
                            style: 'primary'
                        }
                    ]
                ]
            })
        );
    } catch (error) {
        try {
            await ctx.answerCbQuery('Gagal memilih model');
        } catch {}
        return safeReply(ctx, `⚠️ ${esc(error.message)}`);
    }
});
bot.action(/^provider:refresh:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery('Refreshing models...');
    } catch {}
    const result = await providers.fetchModels(ctx.match[1]);
    if (!result.ok) return safeReply(ctx, `⚠️ Refresh gagal: ${esc(result.error)}`);
    return safeReply(
        ctx,
        `✅ Model diperbarui. Ditemukan ${result.models.length} model. Buka Provider List untuk memilih.`,
        {
            ...richKeyboard([[callbackButton('📋 Provider List', 'provider:list')]])
        }
    );
});
bot.action('provider:refresh_active', async (ctx) => {
    if (!isOwner(ctx)) return;
    const active = providers.getActivePublic();
    if (!active.providerId) return safeReply(ctx, 'Model aktif menggunakan AGY Native.');
    try {
        await ctx.answerCbQuery('Refreshing models...');
    } catch {}
    const result = await providers.fetchModels(active.providerId);
    return safeReply(
        ctx,
        result.ok
            ? `✅ ${result.models.length} model berhasil diperbarui.`
            : `⚠️ ${esc(result.error)}`
    );
});
bot.action('provider:test', async (ctx) => {
    if (!isOwner(ctx)) return;
    const active = providers.getActivePublic();
    if (!active.providerId) return safeReply(ctx, 'Model aktif menggunakan AGY Native.');
    try {
        await ctx.answerCbQuery('Testing provider...');
    } catch {}
    const result = await providers.testConnection(active.providerId);
    return safeReply(ctx, result.ok ? `✅ ${esc(result.message)}` : `⚠️ ${esc(result.error)}`);
});
bot.action('provider:native', async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        const selected = providers.setActiveAgy(DEFAULT_MODEL);
        try {
            await ctx.answerCbQuery('Switched to AGY Native');
        } catch {}
        return replyRichPanel(
            ctx,
            richPanel({
                title: '✅ Kembali ke AGY Native',
                rows: [['Model Global', `<code>${escHtml(selected.model)}</code>`]],
                buttons: [
                    [
                        {
                            text: '🔌 AI Provider',
                            callbackData: 'owner:providers',
                            style: 'primary'
                        }
                    ]
                ]
            })
        );
    } catch (error) {
        return safeReply(ctx, `⚠️ ${esc(error.message)}`);
    }
});
bot.action(/^provider:remove:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    const removed = providers.removeProvider(ctx.match[1]);
    try {
        await ctx.answerCbQuery(removed ? 'Provider removed' : 'Provider not found');
    } catch {}
    return safeReply(
        ctx,
        removed
            ? '🗑 Provider dihapus. Model global akan kembali ke AGY Native jika provider tersebut sedang aktif.'
            : 'Provider tidak ditemukan.'
    );
});
bot.action('provider:close', async (ctx) => {
    if (!isOwner(ctx)) return;
    try {
        await ctx.answerCbQuery();
    } catch {}
    try {
        await ctx.deleteMessage();
    } catch {}
});
bot.action(/^owner:set_public:(yes|no)$/, async (ctx) => {
    if (!isOwner(ctx)) return;
    const wantPublic = ctx.match[1] === 'yes';
    setIsPublic(wantPublic);
    const statusStr = wantPublic ? '🟢 Mode Public diaktifkan!' : '🔴 Mode Private diaktifkan!';
    try {
        await ctx.answerCbQuery(statusStr);
    } catch {}
    return sendOwnerPanel(ctx);
});
bot.action('owner:broadcast', async (ctx) => {
    if (!isOwner(ctx)) return;
    chatSteps.set(String(ctx.chat.id), 'awaiting_broadcast');
    return replyRichPanel(
        ctx,
        richPanel({
            title: '📢 Kirim Pesan Broadcast',
            intro: 'Silakan kirimkan teks atau media yang ingin di-broadcast ke semua pengguna bot sekarang.',
            body: 'Kirim teks atau media-nya sekarang, atau tekan tombol Batal.',
            buttons: [cancelRow('cancel_step')]
        })
    );
});
bot.action('act:back_menu', async (ctx) => {
    if (ctx.callbackQuery?.message) {
        try {
            await ctx.telegram.deleteMessage(ctx.chat.id, ctx.callbackQuery.message.message_id);
        } catch {}
    }
    return sendMenuCard(ctx);
});
async function startLoginFlow(ctx, isAddAccount = false) {
    const chatId = String(ctx.chat.id);
    const uctx = getContext(ctx);
    if (pendingLogins.has(chatId)) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '⏳ Sesi Login Masih Menunggu',
                intro: 'Tempel kode autentikasi <code>4/0AX...</code> atau seluruh URL callback ke chat ini.',
                buttons: [
                    [{ text: '✖ Batal Login', callbackData: 'cancel_proc', style: 'danger' }]
                ]
            })
        );
    }
    const titlePrefix = isAddAccount
        ? '➕ *Tambah Akun Google Antigravity Cadangan*'
        : '🔐 *Login Google Antigravity*';
    const intro = await replyRichPanel(
        ctx,
        noticePanel('⏳ Menyiapkan Sesi OAuth Google Antigravity…')
    );
    let login;
    try {
        login = agy.startLoginPTY({
            userContext: uctx,
            isNewAccount: isAddAccount
        });
    } catch (e) {
        return safeEdit(
            ctx,
            intro.message_id,
            `⚠️ Gagal memulai proses PTY: ${esc(String(e).slice(0, 800))}`
        );
    }
    login.isAddAccount = isAddAccount;
    login.userContext = uctx;
    pendingLogins.set(chatId, login);
    const url = await login.waitUrl(9000);
    if (!url) {
        login.kill();
        pendingLogins.delete(chatId);
        const q = await agy.getQuota(uctx).catch(() => null);
        if (q?.ok && !isAddAccount)
            return safeEdit(
                ctx,
                intro.message_id,
                '✅ Akun sudah login dan kuota aktif (/quota OK). Tidak perlu login ulang.'
            );
        return safeEdit(
            ctx,
            intro.message_id,
            `⚠️ Gagal menangkap URL autentikasi (timeout).

Pastikan utilitas \`script\` terpasang di sistem (\`which script\`).
Raw buffer:
\`\`\`
${esc(login.buf).slice(0, 1500)}
\`\`\``,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    const codeTimer = setTimeout(async () => {
        if (!pendingLogins.has(chatId)) return;
        pendingLogins.delete(chatId);
        try {
            login.kill();
        } catch {}
        try {
            await safeReply(
                ctx,
                '⌛ Batas waktu login habis (60s). Jalankan /login lagi untuk membuat tautan baru.'
            );
        } catch {}
    }, 75_000);
    login._codeTimer = codeTimer;
    const loginKeyboard = richKeyboard([
        [
            {
                ...urlButton('🔗 Login dengan Google Antigravity', url),
                style: 'primary'
            }
        ],
        [
            {
                ...callbackButton('✖ Batal Login', 'cancel_proc'),
                style: 'danger'
            }
        ]
    ]);
    await editRichPanel(
        ctx,
        intro.message_id,
        richPanel({
            title: isAddAccount
                ? '➕ Tambah Akun Google Antigravity Cadangan'
                : '🔐 Login Google Antigravity',
            items: [
                'Klik tombol <b>Login dengan Google Antigravity</b> di bawah ini.',
                `Masuk menggunakan akun Google ${isAddAccount ? 'cadangan ' : ''}yang memiliki langganan Antigravity.`,
                'Salin <b>kode autentikasi</b> (<code>4/0AX...</code>) atau <b>seluruh URL callback</b>.',
                'Kirimkan langsung ke chat ini dalam 60 detik.'
            ],
            buttons: [
                [{ text: '🔗 Login dengan Google Antigravity', url, style: 'primary' }],
                [{ text: '✖ Batal Login', callbackData: 'cancel_proc', style: 'danger' }]
            ]
        })
    );
    login
        .waitResult(70_000)
        .then(async (res) => {
            if (!pendingLogins.has(chatId)) return;
            clearTimeout(codeTimer);
            pendingLogins.delete(chatId);
            const q = await agy.getQuota(uctx).catch(() => ({
                ok: false
            }));
            if (q.ok) {
                const saveRes = accounts.saveCurrentTokenAsAccount(uctx);
                const email = saveRes.account?.email || 'Akun Google';
                if (isAddAccount) {
                    await safeReply(
                        ctx,
                        `✅ *Akun Google Cadangan Berhasil Ditambahkan!*

• Email: \`${esc(email)}\`
• Status: \`Ready\`
• Total Terdaftar: \`${saveRes.totalAccounts || 1}\` akun

Fitur *Auto-Failover* aktif: Jika akun aktif kamu mencapai batas kuota, bot akan otomatis beralih ke akun ini! ✨`,
                        {
                            parse_mode: 'Markdown'
                        }
                    );
                } else {
                    await safeReply(
                        ctx,
                        `✅ *Login Berhasil!*

• Akun: \`${esc(email)}\`

\`\`\`
${esc(String(q.j?.response || 'Kuota OK')).slice(0, 1500)}
\`\`\``,
                        {
                            parse_mode: 'Markdown'
                        }
                    );
                }
            } else {
                await safeReply(
                    ctx,
                    `Proses login selesai (exit ${res.code}).
\`\`\`
${esc(res.out).slice(0, 2000)}
\`\`\`
${
    q.error
        ? `
Cek Kuota: \`${esc(String(q.error).slice(0, 500))}\``
        : ''
}`,
                    {
                        parse_mode: 'Markdown'
                    }
                );
            }
        })
        .catch(async (e) => {
            clearTimeout(codeTimer);
            pendingLogins.delete(chatId);
            await safeReply(ctx, `⚠️ Kendala saat login: ${esc(String(e).slice(0, 800))}`);
        });
}
bot.command('login', async (ctx) => {
    const arg = (ctx.message.text || '').split(/\s+/)[1]?.toLowerCase();
    const isForce = arg === 'force' || arg === 'new' || arg === 'ulang';
    return startLoginFlow(ctx, isForce);
});
bot.command(['addaccount', 'addacc'], async (ctx) => startLoginFlow(ctx, true));
async function sendAccountList(ctx) {
    const uctx = getContext(ctx);
    const accList = accounts.listAccounts(uctx);
    if (!accList.length) {
        return replyRichPanel(
            ctx,
            richPanel({
                title: '👥 Daftar Akun Antigravity',
                intro: 'Belum ada akun Antigravity yang terdaftar.',
                body: 'Jalankan <code>/login</code> atau <code>/addaccount</code> untuk menambahkan akun.',
                buttons: [
                    [{ text: '➕ Tambah Akun', callbackData: 'act:addaccount', style: 'success' }]
                ]
            })
        );
    }
    const builder = richPanel({
        title: `👥 Daftar Akun Antigravity (${accList.length} Akun)`,
        intro: '⚡ <b>Auto-Failover:</b> Aktif (otomatis ganti akun jika limit)',
        footerText: ''
    });
    builder.table(
        [
            ['No', 'Email', 'Status Akun', 'Kuota'],
            ...accList.map((a) => [
                String(a.index),
                `<code>${escHtml(a.email)}</code>`,
                a.isActive ? '🟢 Aktif' : '⚪ Cadangan',
                a.status === 'limited' ? '🔴 Limit Kuota' : '✅ Ready'
            ])
        ],
        { bordered: true, striped: true, hasHeader: true }
    );
    builder.paragraph(
        'Ganti manual: <code>/switchaccount &lt;nomor|email&gt;</code> · Hapus akun: <code>/delaccount &lt;nomor|email&gt;</code>'
    );
    builder.buttonRow([
        { text: '➕ Tambah Akun', callbackData: 'act:addaccount', style: 'success' },
        { text: '🔄 Cek Kuota', callbackData: 'act:quota', style: 'primary' }
    ]);
    appendPanelFooter(builder);
    return replyRichPanel(ctx, builder);
}
bot.command(['listaccount', 'listaccounts', 'accounts', 'accs'], sendAccountList);
bot.command(['switchaccount', 'switchacc'], async (ctx) => {
    const uctx = getContext(ctx);
    const arg = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    if (!arg) {
        return safeReply(
            ctx,
            `Gunakan: \`/switchaccount <nomor|email>\`
Lihat daftar akun: /listaccount`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    const res = accounts.switchAccount(uctx, arg);
    if (!res.ok) {
        return safeReply(
            ctx,
            `⚠️ ${esc(res.error)}
Lihat daftar: /listaccount`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    return safeReply(ctx, `✅ *Akun aktif berhasil dialihkan ke:* \`${esc(res.account.email)}\``, {
        parse_mode: 'Markdown'
    });
});
bot.command(['delaccount', 'delacc', 'rmaccount'], async (ctx) => {
    const uctx = getContext(ctx);
    const arg = (ctx.message.text || '').split(/\s+/).slice(1).join(' ').trim();
    if (!arg) {
        return safeReply(
            ctx,
            `Gunakan: \`/delaccount <nomor|email>\`
Lihat daftar akun: /listaccount`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    const res = accounts.removeAccount(uctx, arg);
    if (!res.ok) {
        return safeReply(
            ctx,
            `⚠️ ${esc(res.error)}
Lihat daftar: /listaccount`,
            {
                parse_mode: 'Markdown'
            }
        );
    }
    return safeReply(
        ctx,
        `🗑 Akun \`${esc(res.removed.email)}\` berhasil dihapus. (Tersisa ${res.totalAccounts} akun terdaftar)`,
        {
            parse_mode: 'Markdown'
        }
    );
});
bot.action('act:addaccount', async (ctx) => {
    return startLoginFlow(ctx, true);
});
bot.action('act:quota', async (ctx) => sendQuotaPanel(ctx));
async function saveFileFromCtx(ctx) {
    const dir = wsDir(ctx.chat.id);
    let fileId = null,
        fileName = null;
    const m = ctx.message;
    if (m.document) {
        fileId = m.document.file_id;
        fileName = m.document.file_name || `file-${Date.now()}`;
    } else if (m.photo) {
        const p = m.photo[m.photo.length - 1];
        fileId = p.file_id;
        fileName = `photo-${Date.now()}.jpg`;
    } else if (m.video) {
        fileId = m.video.file_id;
        fileName = m.video.file_name || `video-${Date.now()}.mp4`;
    } else if (m.animation) {
        fileId = m.animation.file_id;
        fileName = m.animation.file_name || `anim-${Date.now()}.mp4`;
    } else if (m.audio) {
        fileId = m.audio.file_id;
        fileName = m.audio.file_name || `audio-${Date.now()}.mp3`;
    } else if (m.voice) {
        fileId = m.voice.file_id;
        fileName = `voice-${Date.now()}.ogg`;
    } else if (m.video_note) {
        fileId = m.video_note.file_id;
        fileName = `videonote-${Date.now()}.mp4`;
    } else if (m.sticker) {
        fileId = m.sticker.file_id;
        const ext = m.sticker.is_video ? 'webm' : m.sticker.is_animated ? 'tgs' : 'webp';
        fileName = `sticker-${Date.now()}.${ext}`;
    } else return null;
    const link = await ctx.telegram.getFileLink(fileId);
    const res = await fetch(link.href);
    const buf = Buffer.from(await res.arrayBuffer());
    const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    let dest = path.join(dir, safe);
    let i = 1;
    while (fs.existsSync(dest)) {
        const ext = path.extname(safe),
            base = path.basename(safe, ext);
        dest = path.join(dir, `${base}_${i}${ext}`);
        i++;
    }
    fs.writeFileSync(dest, buf);
    return {
        dest,
        fileName: path.basename(dest),
        size: buf.length,
        href: link.href
    };
}
async function handleAgyRequest(ctx, userText, opts = {}) {
    if (!canPrompt(ctx)) return deny(ctx);
    const chatId = String(ctx.chat.id);
    const replyToMessageId = opts.replyToMessageId || ctx.message?.message_id || null;
    const replyExtra = replyToMessageId
        ? {
            reply_parameters: {
                message_id: replyToMessageId,
                allow_sending_without_reply: true
            }
        }
        : {};
    if (busy.has(chatId)) {
        await replyRichPanel(
            ctx,
            richPanel({
                title: '⏳ Masih Memproses',
                intro: 'Permintaan sebelumnya masih berjalan. Tunggu sebentar, atau batalkan prosesnya.',
                buttons: isPrivileged(ctx)
                    ? [[{ text: '✖ Batalkan Proses', callbackData: 'cancel_proc', style: 'danger' }]]
                    : undefined
            }),
            { ...replyExtra }
        );
        return;
    }
    busy.add(chatId);
    const uctx = getContext(ctx);
    const s = getSession(chatId);
    const dir = wsDir(chatId);
    const startMs = Date.now();
    const activeSelection = providers.getActive();
    const model = activeSelection.model || DEFAULT_MODEL;
    s.model = model;
    const tgCtx = buildTelegramContext(ctx, dir, s);
    const extra = opts.fileHint
        ? `
[BERKAS] ${opts.fileHint}
`
        : '';
    const histSlice = s.history.slice(-20);
    let prompt;
    if (!histSlice.length) {
        prompt = `${tgCtx}
${extra}
User: ${userText}`;
    } else {
        const conv = histSlice
            .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content}`)
            .join('\n\n');
        prompt = `${tgCtx}
Riwayat percakapan:
${conv}
${extra}
User: ${userText}
Assistant:`;
    }
    const cancelKeyboard = richKeyboard([
        [
            {
                ...callbackButton('🛑 Batalkan', 'cancel_proc'),
                style: 'danger'
            }
        ]
    ]);
    let msg = null;
    try {
        msg = await safeReply(ctx, '💭 Sedang memikir.', {
            ...cancelKeyboard,
            ...replyExtra,
            replaceable: false
        });
    } catch {}
    let full = '';
    let currentTool = null;
    let toolCalls = [];
    let lastEdit = 0;
    let isDone = false;
    let dotCount = 0;
    let isEditing = false;
    const scheduleProgressEdit = async () => {
        if (isDone || !msg || isEditing) return;
        const now = Date.now();
        if (now - lastEdit < 1000) return;
        lastEdit = now;
        isEditing = true;
        let content = '';
        const dots = '.'.repeat((dotCount % 6) + 1);
        if (full) {
            const snippet = full.slice(0, 3600);
            const toolNote = currentTool
                ? `

_⚡ Tool: \`${esc(currentTool)}\`…_`
                : '';
            content = snippet + toolNote;
        } else if (currentTool) {
            content = `💭 *Sedang memikir${dots}*
⚡ Menjalankan: \`${esc(currentTool)}\``;
        } else {
            content = `💭 *Sedang memikir${dots}*`;
        }
        try {
            await ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined, undefined, {
                rich_message: buildRichFromText(content, 'Markdown', cancelKeyboard).build()
            });
        } catch (err) {
            if (err.message && err.message.includes('message is not modified')) return;
            try {
                await ctx.telegram.editMessageText(
                    ctx.chat.id,
                    msg.message_id,
                    undefined,
                    content.replace(/[*_`]/g, ''),
                    cancelKeyboard
                );
            } catch {}
        } finally {
            isEditing = false;
        }
    };
    const progressInterval = setInterval(() => {
        if (isDone) {
            clearInterval(progressInterval);
            return;
        }
        dotCount++;
        scheduleProgressEdit();
    }, 1200);
    try {
        let runner;
        let res;
        if (activeSelection.type === 'custom') {
            const controller = new AbortController();
            const messages = [
                {
                    role: 'system',
                    content: tgCtx
                },
                ...histSlice.map((item) => ({
                    role: item.role === 'assistant' ? 'assistant' : 'user',
                    content: String(item.content || '')
                })),
                {
                    role: 'user',
                    content: `${extra}
${userText}`.trim()
                }
            ];
            runner = {
                cancel: () => controller.abort(),
                promise: providers.chatCompletion({
                    selection: activeSelection,
                    messages,
                    signal: controller.signal
                })
            };
            activeProcesses.set(chatId, runner);
            res = await runner.promise;
        } else {
            runner = agy.runPrompt({
                userContext: uctx,
                prompt,
                workspaceDir: dir,
                model,
                mode: s.mode,
                effort: s.effort,
                agent: s.agent,
                onDelta: (delta, acc) => {
                    full = acc;
                    scheduleProgressEdit();
                },
                onTool: (name) => {
                    currentTool = name;
                    if (!toolCalls.includes(name)) toolCalls.push(name);
                    scheduleProgressEdit();
                }
            });
            activeProcesses.set(chatId, runner);
            res = await runner;
        }
        isDone = true;
        clearInterval(progressInterval);
        activeProcesses.delete(chatId);
        busy.delete(chatId);
        if (res.cancelled) {
            if (msg)
                await safeEdit(ctx, msg.message_id, '🛑 *Proses dibatalkan oleh pengguna.*', {
                    parse_mode: 'Markdown',
                    ...replyExtra
                });
            return;
        }
        if (res.needLogin) {
            if (msg)
                await safeEdit(
                    ctx,
                    msg.message_id,
                    `🔐 Belum login Antigravity. Jalankan /login terlebih dahulu.
\`${esc(res.error).slice(0, 800)}\``,
                    {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    }
                );
            else
                await safeReply(
                    ctx,
                    `🔐 Belum login. Jalankan /login terlebih dahulu.
${esc(res.error).slice(0, 800)}`,
                    { ...replyExtra }
                );
            return;
        }
        const isRateLimited =
            activeSelection.type !== 'custom' &&
            (res.quota ||
                /quota|rate limit|resource_exhausted|429|limit reached|out of credits/i.test(
                    res.error || ''
                ));
        if (isRateLimited) {
            const currentAcc = accounts.getActiveAccount(uctx);
            if (currentAcc) {
                accounts.markAccountLimited(uctx, currentAcc.id);
            }
            const next = accounts.getNextAvailableAccount(uctx, currentAcc?.id);
            if (next.ok) {
                const switchText = `⚠️ *Akun \`${esc(currentAcc?.email || 'utama')}\` mencapai limit kuota.*
🔄 *Otomatis beralih ke akun cadangan: \`${esc(next.account.email)}\`…*`;
                if (msg) {
                    try {
                        await safeEdit(ctx, msg.message_id, switchText, {
                            parse_mode: 'Markdown',
                            replaceable: false,
                            ...replyExtra
                        });
                    } catch {}
                } else {
                    try {
                        await safeReply(ctx, switchText, {
                            parse_mode: 'Markdown',
                            ...replyExtra
                        });
                    } catch {}
                }
                await new Promise((r) => setTimeout(r, 1200));
                return handleAgyRequest(ctx, userText, {
                    ...opts,
                    replyToMessageId,
                    retriedWithNextAccount: true
                });
            } else {
                const allAccs = accounts.listAccounts(uctx);
                const errDesc = `❌ *Semua Akun Antigravity Telah Mencapai Limit*

Semua ${allAccs.length} akun yang terdaftar telah mencapai batas kuota pemakaian.

• Tambah akun cadangan: \`/addaccount\`
• Cek daftar akun: \`/listaccount\``;
                if (msg)
                    await safeEdit(ctx, msg.message_id, errDesc, {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    });
                else
                    await safeReply(ctx, errDesc, {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    });
                return;
            }
        }
        if (!res.ok) {
            const err = (res.error || res.stderr || 'unknown').slice(0, 1500);
            const engineLabel = activeSelection.type === 'custom' ? 'provider API' : 'agy';
            if (res.cancelled) {
                if (msg)
                    await safeEdit(ctx, msg.message_id, '🛑 *Proses dibatalkan oleh pengguna.*', {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    });
                return;
            }
            if (msg)
                await safeEdit(
                    ctx,
                    msg.message_id,
                    `⚠️ Kendala pada ${engineLabel}:
\`\`\`
${esc(err)}
\`\`\``,
                    {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    }
                );
            else
                await safeReply(
                    ctx,
                    `⚠️ Kendala pada ${engineLabel}:
${esc(err)}`,
                    { ...replyExtra }
                );
            return;
        }
        full = res.text || full || '(kosong)';
        s.history.push({
            role: 'user',
            content:
                userText.slice(0, 4000) +
                (opts.fileHint
                    ? `
[${opts.fileHint}]`
                    : '')
        });
        s.history.push({
            role: 'assistant',
            content: full.slice(0, 8000)
        });
        if (res.conversationId) s.conversationId = res.conversationId;
        persist();
        const endsWithApprovalQuestion =
            /\b(apakah kamu setuju|apakah anda setuju|konfirmasi untuk melanjutkan|apakah ingin saya terapkan|lanjutkan eksekusi\?)\b/i.test(
                full.trim().slice(-200)
            );
        const actionButtons = [];
        if (endsWithApprovalQuestion && isPrivileged(ctx)) {
            actionButtons.push([
                {
                    ...callbackButton('✅ Setujui & Lanjutkan', 'act:accept'),
                    style: 'success'
                },
                {
                    ...callbackButton('✖ Batal', 'act:reject'),
                    style: 'danger'
                }
            ]);
        }
        if (isPrivileged(ctx)) {
            actionButtons.push([
                {
                    ...callbackButton('📁 Workspace', 'act:files'),
                    style: 'primary'
                },
                {
                    ...callbackButton('🔄 Sesi Baru', 'act:new'),
                    style: 'danger'
                }
            ]);
        }
        const finalKeyboard = richKeyboard(actionButtons);
        const elapsed = ((Date.now() - startMs) / 1000).toFixed(1);
        const toolSummary = toolCalls.length
            ? `${toolCalls.slice(0, 3).join(', ')}${toolCalls.length > 3 ? ` (+${toolCalls.length - 3})` : ''}`
            : '';
        const aiMeta = { elapsed, model, tools: toolSummary };
        const largeCodeBlocks = [];
        full = full.replace(/```(js|javascript)\n([\s\S]*?)```/g, (match, lang, code) => {
            if (code.length <= 3500) return match;
            largeCodeBlocks.push(code);
            return '📄 Code-nya kepanjangan buat chat, dikirim sebagai file .js di bawah ini.';
        });
        const chunks = chunkRichText(full, 30000);
        if (msg && chunks.length === 1) {
            await safeEdit(ctx, msg.message_id, esc(chunks[0]), {
                parse_mode: 'Markdown',
                replaceable: false,
                aiMeta,
                ...replyExtra,
                ...finalKeyboard
            });
        } else {
            if (msg) {
                try {
                    await ctx.telegram.deleteMessage(ctx.chat.id, msg.message_id);
                } catch {}
            }
            for (let i = 0; i < chunks.length; i++) {
                const isLast = i === chunks.length - 1;
                if (isLast) {
                    await safeReply(ctx, esc(chunks[i]), {
                        parse_mode: 'Markdown',
                        replace: false,
                        replaceable: false,
                        aiMeta,
                        ...(i === 0 ? replyExtra : {}),
                        ...finalKeyboard
                    });
                } else {
                    await safeReply(ctx, esc(chunks[i]), {
                        replace: false,
                        replaceable: false,
                        noFooter: true,
                        ...(i === 0 ? replyExtra : {})
                    });
                }
            }
        }
        const sentCodeFiles = new Set();
        for (let index = 0; index < largeCodeBlocks.length; index += 1) {
            try {
                const fileName =
                    largeCodeBlocks.length > 1
                        ? `scraper-${index + 1}.js`
                        : 'scraper.js';
                const filePath = path.join(dir, fileName);
                fs.writeFileSync(filePath, largeCodeBlocks[index]);
                sentCodeFiles.add(filePath);
                await ctx.replyWithDocument(
                    { source: filePath, filename: fileName },
                    {
                        caption: `📄 ${fileName} (${humanSize(largeCodeBlocks[index].length)})`,
                        ...replyExtra
                    }
                );
            } catch {}
        }
        const doneTime = new Date().toLocaleTimeString('id-ID', {
            hour12: false
        });
        logger.info(
            `\x1b[90m[${doneTime}]\x1b[0m \x1b[32m[DONE]\x1b[0m   User: \x1b[1m${chatId}\x1b[0m | Duration: \x1b[32m${elapsed}s\x1b[0m | Tools: \x1b[33m${toolCalls.length}\x1b[0m`
        );
        try {
            const newFiles = findNewFiles(dir, startMs);
            const uploadedBase = opts.uploadedFile ? path.basename(opts.uploadedFile) : null;
            const toSend = newFiles.filter(
                (f) =>
                    f.path !== opts.uploadedFile &&
                    f.name !== uploadedBase &&
                    !sentCodeFiles.has(f.path)
            );
            const mentionsFile =
                /file|berkas|disimpan|saved|workspace|\.pdf|\.png|\.jpg|\.zip|\.txt|\.docx|\.xlsx|\.mp4|\.json|\.js|\.ts|\.py/i.test(
                    full
                );
            const shouldSend = toSend.length > 0 && (mentionsFile || toSend.length <= 2);
            if (shouldSend) {
                for (const f of toSend.slice(0, 3)) {
                    if (f.size > 45 * 1024 * 1024) continue;
                    try {
                        await ctx.replyWithDocument(
                            {
                                source: f.path,
                                filename: f.name
                            },
                            {
                                caption: `📄 ${f.name} (${humanSize(f.size)})`,
                                ...replyExtra
                            }
                        );
                    } catch {}
                }
            }
        } catch {}
    } catch (e) {
        isDone = true;
        clearInterval(progressInterval);
        activeProcesses.delete(chatId);
        busy.delete(chatId);
        const err = String(e.stack || e).slice(0, 1500);
        if (msg)
            try {
                await safeEdit(
                    ctx,
                    msg.message_id,
                    `💥 Terjadi kendala:
\`\`\`
${esc(err)}
\`\`\``,
                    {
                        parse_mode: 'Markdown',
                        ...replyExtra
                    }
                );
            } catch {}
        else await safeReply(ctx, `💥 Terjadi kendala: ${esc(err)}`, { ...replyExtra });
    }
}
async function handleFileMessage(ctx) {
    try {
        const chatId = String(ctx.chat.id);
        if (chatSteps.get(chatId) === 'awaiting_provider_models') {
        if (!isOwner(ctx)) {
            chatSteps.delete(chatId);
            providerDrafts.delete(chatId);
            return safeReply(ctx, '⛔ Hanya owner yang dapat mengatur provider.');
        }
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
            providerDrafts.delete(chatId);
            if (trimmed.toLowerCase().startsWith('/cancel')) {
                return safeReply(ctx, '🛑 Penambahan model dibatalkan.');
            }
        } else {
            const draft = providerDrafts.get(chatId) || {};
            const modelIds = parseModelIds(trimmed);
            if (!modelIds.length) {
                return replyRichPanel(
                    ctx,
                    richPanel({
                        title: '⚠️ Model ID Tidak Terbaca',
                        intro: 'Tidak ada Model ID yang bisa dibaca dari pesanmu.',
                        body: 'Tempel daftar Model ID sekaligus — satu baris satu model, boleh pakai penomoran.',
                        pre: `1. model-pertama
2. model-kedua
3. model-ketiga`,
                        buttons: [cancelRow('cancel_step')]
                    })
                );
            }
            try {
                const { item, saved, added } = saveBulkModels(draft.providerId, modelIds);
                chatSteps.delete(chatId);
                providerDrafts.delete(chatId);
                return replyRichPanel(
                    ctx,
                    richPanel({
                        title: '✅ Model Berhasil Ditambahkan',
                        rows: [
                            ['Provider', `<b>${escHtml(item.name)}</b>`],
                            ['Model Baru', `<code>${added} model</code>`],
                            ['Total Tersimpan', `<code>${saved.length} model</code>`]
                        ],
                        items: modelIds
                            .slice(0, 20)
                            .map((model) => `<code>${escHtml(model)}</code>`),
                        buttons: [
                            [
                                {
                                    text: '📋 Provider List',
                                    callbackData: 'provider:list',
                                    style: 'primary'
                                },
                                {
                                    text: '⬅️ Kembali ke Menu',
                                    callbackData: 'act:back_menu',
                                    style: 'primary'
                                }
                            ]
                        ]
                    })
                );
            } catch (error) {
                chatSteps.delete(chatId);
                providerDrafts.delete(chatId);
                return safeReply(ctx, `⚠️ ${esc(error.message)}`);
            }
        }
    }
    if (chatSteps.get(chatId) === 'awaiting_broadcast') {
            chatSteps.delete(chatId);
            const photo = ctx.message.photo ? ctx.message.photo.slice(-1)[0] : null;
            const caption = (ctx.message.caption || '').trim();
            if (photo) {
                return executeBroadcast(ctx, caption, {
                    photoId: photo.file_id
                });
            }
        }
        const m = await safeReply(ctx, '⏳ Menyimpan berkas…');
        const saved = await saveFileFromCtx(ctx);
        if (!saved) return safeEdit(ctx, m.message_id, '⚠️ Gagal menyimpan berkas.');
        const caption = (ctx.message.caption || '').trim();
        const dir = wsDir(ctx.chat.id);
        const s = getSession(ctx.chat.id);
        s.history.push({
            role: 'user',
            content: `[file: ${saved.fileName} (${humanSize(saved.size)}) -> ${saved.dest}${caption ? ` | caption: ${caption}` : ''}]`
        });
        persist();
        await safeEdit(
            ctx,
            m.message_id,
            `✅ Disimpan: \`${esc(saved.fileName)}\` (${humanSize(saved.size)})
Lokasi: \`${esc(saved.dest)}\`
${
    caption
        ? `Catatan: ${esc(caption)}
`
        : ''
}Aksi: /cat ${saved.fileName} | /get ${saved.fileName}`,
            {
                parse_mode: 'Markdown'
            }
        );
        if (caption) {
            const hint = `Berkas baru diunggah: ${saved.fileName} (${humanSize(saved.size)}) di ${saved.dest}. Instruksi: "${caption}". Analisis/proses berkas sesuai kebutuhan (workspace: ${dir}).`;
            setTimeout(
                () =>
                    handleAgyRequest(ctx, caption, {
                        fileHint: hint,
                        uploadedFile: saved.dest
                    }),
                400
            );
        }
    } catch (e) {
        await safeReply(ctx, `⚠️ Gagal memproses berkas: ${esc(String(e).slice(0, 800))}`);
    }
}
const KNOWN_COMMANDS = [
    'start',
    'help',
    'menu',
    'status',
    'quota',
    'models',
    'model',
    'provider',
    'mode',
    'effort',
    'agent',
    'persona',
    'character',
    'personality',
    'prompt',
    'githubauth',
    'ghauth',
    'vercelauth',
    'vcauth',
    'new',
    'clear',
    'reset',
    'skills',
    'skill',
    'addskills',
    'addskill',
    'rmskill',
    'delskill',
    'plugin',
    'mcp',
    'files',
    'ls',
    'workspace',
    'get',
    'send',
    'download',
    'cat',
    'rm',
    'cancel',
    'owner',
    'backup',
    'broadcast',
    'login',
    'addaccount',
    'addacc',
    'listaccount',
    'listaccounts',
    'accounts',
    'accs',
    'switchaccount',
    'switchacc',
    'delaccount',
    'delacc',
    'rmaccount'
];
function levenshtein(a, b) {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
        for (let j = 1; j <= b.length; j += 1) {
            rows[i][j] = Math.min(
                rows[i - 1][j] + 1,
                rows[i][j - 1] + 1,
                rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
    }
    return rows[a.length][b.length];
}
function commandSimilarity(typed, known) {
    const longest = Math.max(typed.length, known.length);
    if (!longest) return 100;
    return Math.round((1 - levenshtein(typed, known) / longest) * 100);
}
function findClosestCommand(typed) {
    let best = null;
    for (const known of KNOWN_COMMANDS) {
        const similarity = commandSimilarity(typed, known);
        if (!best || similarity > best.similarity) {
            best = { command: known, similarity };
        }
    }
    return best;
}
async function sendUnknownCommandPanel(ctx, typed) {
    const closest = findClosestCommand(typed);
    const builder = new RichHTML();
    if (closest && closest.similarity >= 60) {
        builder
            .heading(2, `🤔 Maksud kamu /${closest.command}?`)
            .divider()
            .paragraph(
                `Command <code>/${escHtml(typed)}</code> tidak dikenali. Command yang paling mirip adalah <code>/${closest.command}</code>.`
            )
            .table(
                [
                    ['Command yang kamu ketik', 'Command yang dimaksud', 'Kemiripan'],
                    [
                        `<code>/${escHtml(typed)}</code>`,
                        `<code>/${closest.command}</code>`,
                        `${closest.similarity}%`
                    ]
                ],
                { bordered: true, striped: true, hasHeader: true }
            )
            .buttonRow([
                {
                    text: `▶️ Jalankan /${closest.command}`,
                    callbackData: `cmd:run:${closest.command}`,
                    style: 'success'
                },
                {
                    text: '⌘ Daftar Command',
                    callbackData: 'act:commands',
                    style: 'primary'
                }
            ]);
    } else {
        builder
            .heading(2, '❓ Command Tidak Dikenali')
            .divider()
            .paragraph(
                `Command <code>/${escHtml(typed)}</code> tidak dikenali dan tidak ada command yang mirip.`
            )
            .buttonRow([
                {
                    text: '⌘ Daftar Command',
                    callbackData: 'act:commands',
                    style: 'primary'
                },
                {
                    text: '⬅️ Kembali ke Menu',
                    callbackData: 'act:back_menu',
                    style: 'primary'
                }
            ]);
    }
    if (CHAT_WATERMARK) builder.footer(escHtml(CHAT_WATERMARK));
    return sendRichPanel(ctx, builder.build());
}
const RUNNABLE_COMMANDS = {
    start: (ctx) => sendMenuCard(ctx),
    help: (ctx) => sendMenuCard(ctx),
    menu: (ctx) => sendMenuCard(ctx),
    quota: (ctx) => sendQuotaPanel(ctx),
    owner: (ctx) => sendOwnerPanel(ctx),
    persona: (ctx) => replyRichPanel(ctx, renderPersonaMenu(ctx))
};
bot.action(/^cmd:run:([a-z]+)$/, async (ctx) => {
    const command = ctx.match[1];
    const runner = RUNNABLE_COMMANDS[command];
    if (runner) return runner(ctx);
    return replyRichPanel(
        ctx,
        richPanel({
            title: `▶️ Jalankan /${command}`,
            intro: `Ketik <code>/${command}</code> langsung di chat untuk menjalankannya.`,
            buttons: [
                [
                    {
                        text: '⬅️ Kembali ke Menu',
                        callbackData: 'act:back_menu',
                        style: 'primary'
                    }
                ]
            ]
        })
    );
});
bot.on(
    ['document', 'photo', 'video', 'animation', 'audio', 'voice', 'video_note', 'sticker'],
    handleFileMessage
);
function detectNaturalIntent(text) {
    const lower = text.toLowerCase().trim();
    const words = lower.split(/\s+/).filter(Boolean);
    const hasUrl = /https?:\/\/\S+/.test(lower);
    const githubUrl = text.match(/https?:\/\/github\.com\/[^\s]+/i);
    if (/\b(install|tambah|pasang|add)\b.*\bskill/.test(lower) && githubUrl) {
        return { intent: 'addskill', arg: githubUrl[0] };
    }
    if (hasUrl) return null;
    const broadcastMatch = text.match(/^broadcast\b[:\s]+([\s\S]+)$/i);
    if (broadcastMatch) {
        return { intent: 'broadcast', arg: broadcastMatch[1].trim() };
    }
    if (/^broadcast$/i.test(lower)) {
        return { intent: 'broadcast', arg: '' };
    }
    if (
        /\b(backup|back up|bekap)\b/.test(lower) &&
        /(script|bot|file|zip|kirim|buat|bikin|tolong|coba|dulu|sekarang)/.test(lower)
    ) {
        return { intent: 'backup' };
    }
    const removeSkillMatch = lower.match(/^(?:hapus|remove|delete)\s+skill\s+([a-z0-9_-]+)$/);
    if (removeSkillMatch) {
        return { intent: 'rmskill', arg: removeSkillMatch[1] };
    }
    const modelMatch = text.match(/^(?:ganti|ubah|set)\s+model\s+(?:ke|jadi)\s+(\S+)$/i);
    if (modelMatch) {
        return { intent: 'model', arg: modelMatch[1] };
    }
    if (words.length > 8) return null;
    if (/\b(tambah|add)\s+akun\b/.test(lower) || /^login(\s+akun)?$/.test(lower)) {
        return { intent: 'addaccount' };
    }
    if (
        /\b(kuota|quota)\b/.test(lower) &&
        /(cek|lihat|liat|tampil|berapa|sisa|^kuota$|^quota$)/.test(lower)
    ) {
        return { intent: 'quota' };
    }
    if (
        /\b(daftar|list|lihat|liat|tampil\w*)\s+akun\b/.test(lower) ||
        /^akun\s+(saya|ku)$/.test(lower)
    ) {
        return { intent: 'accounts' };
    }
    if (/\bstatus\b/.test(lower) && /(bot|akun|sesi|tampil|cek|lihat|liat|^status$)/.test(lower)) {
        return { intent: 'status' };
    }
    if (/\b(panel|menu)\s+owner\b/.test(lower)) {
        return { intent: 'owner' };
    }
    if (
        /^(menu|start|mulai|buka menu|tampilkan menu|tampilin menu|lihat|liat menu|menu utama)$/.test(
            lower
        )
    ) {
        return { intent: 'menu' };
    }
    if (/\b(sesi baru|chat baru|reset chat|mulai baru|clear chat|bersihkan chat)\b/.test(lower)) {
        return { intent: 'new' };
    }
    if (
        /\b(file|workspace)\b/.test(lower) &&
        /(lihat|liat|tampil|daftar|cek|^files$|^workspace$)/.test(lower)
    ) {
        return { intent: 'files' };
    }
    if (/\bmodel\b/.test(lower) && /(daftar|list|lihat|liat|tampil|ganti|cek)/.test(lower)) {
        return { intent: 'models' };
    }
    if (/\bskill/.test(lower) && /(daftar|list|apa aja|lihat|liat|tampil|cek)/.test(lower)) {
        return { intent: 'skills' };
    }
    return null;
}

async function routeNaturalIntent(ctx, text) {
    const detected = detectNaturalIntent(text);
    if (!detected) return false;
    if (detected.intent === 'backup') {
        if (!isOwner(ctx)) return false;
        await sendBackup(ctx);
        return true;
    }
    if (detected.intent === 'broadcast') {
        if (!isOwner(ctx)) {
            await safeReply(ctx, '⛔ Perintah ini khusus untuk Owner.');
            return true;
        }
        if (!detected.arg) {
            chatSteps.set(String(ctx.chat.id), 'awaiting_broadcast');
            await replyRichPanel(
                ctx,
                richPanel({
                    title: '📢 Kirim Pesan Broadcast',
                    intro: 'Silakan kirimkan teks atau media yang ingin di-broadcast ke semua pengguna bot.',
                    body: 'Kirim teks atau media-nya sekarang, atau tekan tombol Batal.',
                    buttons: [cancelRow('cancel_step')]
                })
            );
            return true;
        }
        await executeBroadcast(ctx, detected.arg);
        return true;
    }
    if (detected.intent === 'quota') await sendQuotaPanel(ctx);
    else if (detected.intent === 'status') await sendStatusPanel(ctx);
    else if (detected.intent === 'menu') await sendMenuCard(ctx);
    else if (detected.intent === 'owner') await sendOwnerPanel(ctx);
    else if (detected.intent === 'files') await sendWorkspaceFiles(ctx);
    else if (detected.intent === 'new') await startNewSession(ctx);
    else if (detected.intent === 'models') await sendModelsPanel(ctx);
    else if (detected.intent === 'model') await handleModelCommand(ctx, detected.arg);
    else if (detected.intent === 'addaccount') await startLoginFlow(ctx, true);
    else if (detected.intent === 'accounts') await sendAccountList(ctx);
    else if (detected.intent === 'skills') await sendSkillsPanel(ctx);
    else if (detected.intent === 'addskill') await handleAddSkill(ctx, detected.arg);
    else if (detected.intent === 'rmskill') await handleRemoveSkill(ctx, detected.arg);
    else return false;
    return true;
}

bot.on('text', async (ctx, next) => {
    const chatId = String(ctx.chat.id);
    const uctx = getContext(ctx);
    const textRaw = ctx.message.text || '';
    const trimmed = textRaw.trim();
    const providerStep = chatSteps.get(chatId);
    if (providerStep && providerStep.startsWith('provider_')) {
        if (!isOwner(ctx)) {
            chatSteps.delete(chatId);
            providerDrafts.delete(chatId);
            return safeReply(ctx, '⛔ Hanya owner yang dapat mengatur provider.');
        }
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
            providerDrafts.delete(chatId);
            if (trimmed.toLowerCase().startsWith('/cancel')) {
                return safeReply(ctx, '🛑 Penambahan provider dibatalkan.');
            }
        } else {
            const draft = providerDrafts.get(chatId) || {};
            if (providerStep === 'provider_format') {
                const typed = trimmed.toLowerCase();
                if (typed.includes('anthropic')) return continueProviderAdd(ctx, 'anthropic');
                if (typed.includes('openai')) return continueProviderAdd(ctx, 'openai');
                return startProviderAdd(ctx);
            }
            if (providerStep === 'provider_name') {
                draft.name = trimmed.slice(0, 60);
                providerDrafts.set(chatId, draft);
                chatSteps.set(chatId, 'provider_base_url');
                return replyRichPanel(
                    ctx,
                    providerStepPanel({
                        step: 3,
                        title: '🌐 Base URL Provider',
                        intro:
                            draft.apiFormat === 'anthropic'
                                ? 'Kirim <b>Base URL Anthropic</b> provider kamu.'
                                : 'Kirim <b>Base URL API</b> provider kamu.',
                        draft,
                        body: 'Contoh formatnya:',
                        pre:
                            draft.apiFormat === 'anthropic'
                                ? 'https://api.example.com/anthropic'
                                : 'https://api.example.com/v1'
                    })
                );
            }
            if (providerStep === 'provider_base_url') {
                try {
                    const parsed = new URL(trimmed);
                    if (
                        parsed.protocol !== 'https:' &&
                        !(
                            parsed.protocol === 'http:' &&
                            ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
                        )
                    ) {
                        throw new Error('Gunakan HTTPS. HTTP hanya diizinkan untuk localhost.');
                    }
                    draft.baseURL = trimmed.replace(/\/+$/, '');
                    providerDrafts.set(chatId, draft);
                    chatSteps.set(chatId, 'provider_api_key');
                    return replyRichPanel(
                        ctx,
                        providerStepPanel({
                            step: 4,
                            title: '🔑 API Key Provider',
                            intro: 'Kirim <b>API Key</b> provider kamu.',
                            draft,
                            items: [
                                'Pesan berisi API Key akan <b>langsung dihapus</b> dari chat setelah diterima.',
                                'API Key disimpan terenkripsi dan tidak pernah ditampilkan lagi.'
                            ],
                            body: 'Contoh formatnya:',
                            pre: 'sk-xxxxxxxxxxxxxxxx'
                        })
                    );
                } catch (error) {
                    return replyRichPanel(
                        ctx,
                        providerStepPanel({
                            step: 3,
                            title: '⚠️ Base URL Tidak Valid',
                            intro: escHtml(error.message),
                            draft,
                            body: 'Kirim ulang Base URL yang benar. Contoh formatnya:',
                            pre:
                                draft.apiFormat === 'anthropic'
                                    ? 'https://api.example.com/anthropic'
                                    : 'https://api.example.com/v1'
                        })
                    );
                }
            }
            if (providerStep === 'provider_api_key') {
                draft.apiKey = trimmed;
                try {
                    await ctx.deleteMessage();
                } catch {}
                try {
                    const created = providers.createProvider({
                        name: draft.name,
                        baseURL: draft.baseURL,
                        apiKey: draft.apiKey,
                        apiFormat: draft.apiFormat || 'openai',
                        models: []
                    });
                    draft.providerId = created.id;
                    draft.apiKey = null;
                    providerDrafts.set(chatId, draft);
                    const result = await providers.fetchModels(created.id);
                    chatSteps.set(chatId, 'provider_model');
                    draft.name = created.name;
                    draft.baseURL = created.baseURL;
                    draft.apiFormat = created.apiFormat;
                    providerDrafts.set(chatId, draft);
                    if (result.ok) {
                        const shown = result.models.slice(0, MODELS_PAGE_SIZE);
                        const builder = providerStepPanel({
                            step: 5,
                            title: '🤖 Pilih Model Global',
                            intro: `Provider <b>${escHtml(created.name)}</b> tersimpan dan daftar model berhasil diambil.`,
                            draft,
                            body: 'Kirim satu Model ID untuk dijadikan model global aktif, atau tempel banyak Model ID sekaligus (satu baris satu model) untuk disimpan semua — model pertama yang jadi aktif.',
                            deferCancel: true
                        });
                        builder.divider();
                        builder.heading(3, `📜 Model Ditemukan (${result.models.length})`);
                        builder.table(
                            [
                                ['No', 'Model'],
                                ...shown.map((model, index) => [
                                    String(index + 1),
                                    `<code>${escHtml(model)}</code>`
                                ])
                            ],
                            { bordered: true, striped: true, hasHeader: true }
                        );
                        if (result.models.length > MODELS_PAGE_SIZE) {
                            builder.paragraph(
                                `… dan ${result.models.length - MODELS_PAGE_SIZE} model lainnya.`
                            );
                        }
                        builder.buttonRow(cancelRow('provider:cancel_add'));
                        appendPanelFooter(builder);
                        return replyRichPanel(ctx, builder);
                    }
                    return replyRichPanel(
                        ctx,
                        providerStepPanel({
                            step: 5,
                            title: '🤖 Kirim Model ID Manual',
                            intro: `Provider <b>${escHtml(created.name)}</b> tersimpan, tetapi daftar model otomatis gagal diambil.`,
                            draft,
                            pre: String(result.error || '').slice(0, 500),
                            items: [
                                'Tempel daftar Model ID sekaligus — satu baris satu model, boleh pakai penomoran, koma, atau spasi.',
                                'Semua model akan disimpan, model pertama jadi model global aktif.',
                                'Contoh: <code>1. model-pertama</code>, <code>2. model-kedua</code>'
                            ]
                        })
                    );
                } catch (error) {
                    chatSteps.delete(chatId);
                    providerDrafts.delete(chatId);
                    return safeReply(ctx, `⚠️ Gagal menyimpan provider: ${esc(error.message)}`);
                }
            }
            if (providerStep === 'provider_model') {
                const modelIds = parseModelIds(trimmed);
                if (!modelIds.length) {
                    return replyRichPanel(
                        ctx,
                        providerStepPanel({
                            step: 5,
                            title: '⚠️ Model ID Tidak Terbaca',
                            intro: 'Tidak ada Model ID yang bisa dibaca dari pesanmu.',
                            draft,
                            body: 'Kirim satu Model ID, atau tempel daftarnya sekaligus — satu baris satu model, boleh pakai penomoran.',
                            pre: `1. model-pertama
2. model-kedua
3. model-ketiga`
                        })
                    );
                }
                try {
                    const { saved, added } = saveBulkModels(draft.providerId, modelIds);
                    const selected = providers.setActiveCustom(draft.providerId, modelIds[0]);
                    chatSteps.delete(chatId);
                    providerDrafts.delete(chatId);
                    return replyRichPanel(
                        ctx,
                        richPanel({
                            title: '🎉 Provider Berhasil Diaktifkan!',
                            rows: [
                                ['Provider', `<b>${escHtml(selected.providerName)}</b>`],
                                ['Format API', providerFormatLabel(selected.apiFormat)],
                                ['Model Global Aktif', `<code>${escHtml(selected.model)}</code>`],
                                ['Model Baru Tersimpan', `<code>${added} model</code>`],
                                ['Total Model Tersimpan', `<code>${saved.length} model</code>`]
                            ],
                            items: modelIds
                                .slice(0, 20)
                                .map((model) => `<code>${escHtml(model)}</code>`),
                            body: 'Semua pengguna akan memakai model global ini saat bot dalam mode Public.',
                            buttons: [
                                [
                                    {
                                        text: '📋 Provider List',
                                        callbackData: 'provider:list',
                                        style: 'primary'
                                    },
                                    {
                                        text: '⬅️ Kembali ke Menu',
                                        callbackData: 'act:back_menu',
                                        style: 'primary'
                                    }
                                ]
                            ]
                        })
                    );
                } catch (error) {
                    return replyRichPanel(
                        ctx,
                        providerStepPanel({
                            step: 5,
                            title: '⚠️ Gagal Mengaktifkan Provider',
                            intro: escHtml(error.message),
                            draft,
                            body: 'Kirim ulang Model ID-nya, satu baris satu model kalau banyak.'
                        })
                    );
                }
            }
        }
    }
    if (chatSteps.get(chatId) === 'awaiting_broadcast') {
        chatSteps.delete(chatId);
        if (trimmed.startsWith('/cancel') || trimmed.toLowerCase() === 'batal') {
            return safeReply(ctx, '🛑 *Broadcast dibatalkan.*', {
                parse_mode: 'Markdown'
            });
        }
        return executeBroadcast(ctx, textRaw);
    }
    if (chatSteps.get(chatId) === 'awaiting_persona') {
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
        } else {
            chatSteps.delete(chatId);
            const s = getSession(chatId);
            s.persona = trimmed;
            persist();
            return safeReply(
                ctx,
                `✅ *Karakter Persona Berhasil Disimpan!*

_Prompt:_ "${esc(trimmed)}"

Mulai sekarang AI akan berbicara dengan gaya tersebut. Coba sapa AI! ✨`,
                {
                    parse_mode: 'Markdown'
                }
            );
        }
    }
    if (chatSteps.get(chatId) === 'awaiting_skill_repo') {
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
        } else {
            chatSteps.delete(chatId);
            const waitMsg = await safeReply(
                ctx,
                `⏳ Mengunduh dan memasang skill dari \`${esc(trimmed)}\`…`,
                {
                    parse_mode: 'Markdown'
                }
            );
            const res = await agy.addSkillFromGit(uctx, trimmed);
            if (!res.ok) {
                return safeEdit(
                    ctx,
                    waitMsg.message_id,
                    `⚠️ Gagal menambahkan skill:
\`${esc(res.error)}\``,
                    {
                        parse_mode: 'Markdown'
                    }
                );
            }
            const list = res.installed
                .map((s) => `• \`${esc(s.name)}\` — ${esc(s.title || s.name)}`)
                .join('\n');
            return safeEdit(
                ctx,
                waitMsg.message_id,
                `✅ *Skill Berhasil Ditambahkan!*

Sumber: \`${esc(res.url)}\`
Skill terpasang:
${list}

Gunakan \`/skill <nama>\` untuk membaca instruksi, atau \`/skills\` untuk melihat semua skill. ✨`,
                {
                    parse_mode: 'Markdown'
                }
            );
        }
    }
    if (chatSteps.get(chatId) === 'awaiting_github_token') {
        try {
            await ctx.deleteMessage();
        } catch {}
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
        } else {
            chatSteps.delete(chatId);
            const wait = await replyRichPanel(ctx, noticePanel('⏳ Menghubungkan Akun GitHub…'));
            const res = await agy.loginGithub(uctx, trimmed);
            if (!res.ok) {
                return editRichPanel(
                    ctx,
                    wait.message_id,
                    authErrorPanel('⚠️ Gagal Menghubungkan GitHub', res.error)
                );
            }
            return editRichPanel(ctx, wait.message_id, githubConnectedPanel(res.user));
        }
    }
    if (chatSteps.get(chatId) === 'awaiting_vercel_token') {
        try {
            await ctx.deleteMessage();
        } catch {}
        if (trimmed.startsWith('/')) {
            chatSteps.delete(chatId);
        } else {
            chatSteps.delete(chatId);
            const wait = await replyRichPanel(ctx, noticePanel('⏳ Menghubungkan Akun Vercel…'));
            const res = await agy.loginVercel(uctx, trimmed);
            if (!res.ok) {
                return editRichPanel(
                    ctx,
                    wait.message_id,
                    authErrorPanel('⚠️ Gagal Menghubungkan Vercel', res.error)
                );
            }
            return editRichPanel(ctx, wait.message_id, vercelConnectedPanel(res.username));
        }
    }
    const pending = pendingLogins.get(chatId);
    if (pending) {
        let code = null;
        const urlMatch = trimmed.match(/https?:\/\/antigravity\.google\/oauth-callback[^\s]*/i);
        if (urlMatch) {
            try {
                const u = new URL(urlMatch[0]);
                code = u.searchParams.get('code');
            } catch {}
            if (!code) {
                const m2 = urlMatch[0].match(/[?&]code=([^&]+)/);
                if (m2) code = decodeURIComponent(m2[1]);
            }
        }
        if (!code) {
            const bare = trimmed.match(/4\/[0-9A-Za-z_\-]{20,}/);
            if (bare) code = bare[0];
        }
        if (code) {
            try {
                clearTimeout(pending._codeTimer);
                await safeReply(
                    ctx,
                    `📥 Kode otorisasi diterima (\`${esc(code.slice(0, 16))}…\`), meneruskan ke agy…`,
                    {
                        parse_mode: 'Markdown'
                    }
                );
                pending.sendCode(code);
                const res = await pending.waitResult(65_000);
                pendingLogins.delete(String(ctx.chat.id));
                const q = await agy.getQuota(uctx).catch(() => ({
                    ok: false,
                    error: 'Gagal cek kuota'
                }));
                if (q.ok) {
                    const saveRes = accounts.saveCurrentTokenAsAccount(uctx);
                    const email = saveRes.account?.email || 'Akun Google';
                    await safeReply(
                        ctx,
                        `✅ *Login Google Antigravity Berhasil!*
• Akun: \`${esc(email)}\`
\`\`\`
${esc(String(q.j?.response || 'OK')).slice(0, 1500)}
\`\`\``,
                        {
                            parse_mode: 'Markdown'
                        }
                    );
                } else {
                    await safeReply(
                        ctx,
                        `Proses PTY selesai (exit ${res.code}).
\`\`\`
${esc(res.out).slice(0, 2000)}
\`\`\`
Kuota: ${esc(String(q.error || res.out).slice(0, 800))}`,
                        {
                            parse_mode: 'Markdown'
                        }
                    );
                }
            } catch (e) {
                pendingLogins.delete(String(ctx.chat.id));
                await safeReply(ctx, `⚠️ Gagal memproses kode: ${esc(String(e).slice(0, 800))}`);
            }
            return;
        }
        if (trimmed.startsWith('/')) {
        } else {
            await replyRichPanel(
                ctx,
                richPanel({
                    title: '⏳ Menunggu Kode Login',
                    intro: 'Tempel kode autentikasi <code>4/0AX...</code> atau seluruh URL callback ke chat ini.',
                    buttons: [
                        [{ text: '✖ Batal Login', callbackData: 'cancel_proc', style: 'danger' }]
                    ]
                })
            );
            return;
        }
    }
    if (!trimmed.startsWith('/')) {
        if (isPrivileged(ctx)) {
            const handled = await routeNaturalIntent(ctx, trimmed).catch((err) => {
                logger.error('[routeNaturalIntent error]', err);
                return false;
            });
            if (handled) return;
        }
        handleAgyRequest(ctx, trimmed).catch((err) =>
            logger.error('[handleAgyRequest error]', err)
        );
        return;
    }
    const typedCommand = trimmed.slice(1).split(/\s+/)[0].split('@')[0].toLowerCase();
    if (typedCommand && !KNOWN_COMMANDS.includes(typedCommand)) {
        return sendUnknownCommandPanel(ctx, typedCommand);
    }
    return next();
});
bot.catch((err, ctx) => {
    logger.error('[bot error]', err);
    try {
        safeReply(ctx, `💥 ${String(err).slice(0, 800)}`);
    } catch {}
});
let isBotRunning = false;
async function main() {
    try {
        try {
            const setup = require('./setup.js');
            await setup.ensureAgyInstalled();
        } catch (e) {
            logger.warn('[agy-telegram-bot] Peringatan saat cek agy CLI:', e.message);
        }
        const me = await bot.telegram.getMe();
        const ver = await agy.agyVersion().catch(() => ({
            version: 'unknown'
        }));
        logger.printBanner(me, ver, {
            botName: BOT_NAME,
            defaultModel: DEFAULT_MODEL,
            isPublic: getIsPublic(),
            allowedCount: ALLOWED.length,
            watermark: CHAT_WATERMARK
        });
        bot.launch({
            dropPendingUpdates: true
        });
        isBotRunning = true;
    } catch (err) {
        logger.error('[agy-telegram-bot] Gagal memulai bot:', err);
        process.exit(1);
    }
}
process.once('SIGINT', () => {
    if (isBotRunning) {
        try {
            bot.stop('SIGINT');
        } catch {}
    }
    process.exit(0);
});
process.once('SIGTERM', () => {
    if (isBotRunning) {
        try {
            bot.stop('SIGTERM');
        } catch {}
    }
    process.exit(0);
});
main();
