const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir() || process.env.HOME || '/home/container';
const DATA_DIR = path.resolve(__dirname, '../data');
const USERS_ROOT = path.join(DATA_DIR, 'users');
const BUNDLED_SKILLS_DIR = path.resolve(__dirname, '../skills');
const DEFAULT_SKILLS = ['muse-scraping-engineer'];

function installDefaultSkills(userContext) {
    for (const skillName of DEFAULT_SKILLS) {
        const sourceDir = path.join(BUNDLED_SKILLS_DIR, skillName);
        const sourceSkill = path.join(sourceDir, 'SKILL.md');
        if (!fs.existsSync(sourceSkill)) continue;

        const targetBases = [
            userContext.skillsDir,
            path.join(userContext.userHome, '.gemini/antigravity-cli/builtin/skills')
        ];

        for (const base of targetBases) {
            try {
                const destDir = path.join(base, skillName);
                const destSkill = path.join(destDir, 'SKILL.md');
                const outdated =
                    !fs.existsSync(destSkill) ||
                    fs.statSync(destSkill).size !== fs.statSync(sourceSkill).size;
                if (!outdated) continue;
                fs.mkdirSync(destDir, { recursive: true });
                fs.cpSync(sourceDir, destDir, { recursive: true, force: true });
            } catch {}
        }
    }
}

fs.mkdirSync(USERS_ROOT, { recursive: true });

function getUserContext(userId) {
    const safeId = String(userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const userDir = path.join(USERS_ROOT, safeId);
    const userHome = path.join(userDir, 'home');
    const workspaceDir = path.join(userDir, 'workspace');
    const skillsDir = path.join(userDir, 'skills');
    const sessionFile = path.join(userDir, 'session.json');
    const accountsFile = path.join(userDir, 'accounts.json');

    fs.mkdirSync(userDir, { recursive: true });
    fs.mkdirSync(userHome, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(skillsDir, { recursive: true });
    installDefaultSkills({ userHome, skillsDir });

    return {
        userId: safeId,
        userDir,
        userHome,
        workspaceDir,
        skillsDir,
        sessionFile,
        accountsFile
    };
}

function getUserSession(userContext, defaults = {}) {
    const defaultModel = defaults.model || 'gemini-3.8-flash-medium';
    const defaultMode = defaults.mode || 'auto';
    const defaultEffort = defaults.effort || 'medium';

    let sess = {
        history: [],
        model: defaultModel,
        mode: defaultMode,
        effort: defaultEffort,
        agent: null,
        persona: null,
        conversationId: null,
        createdAt: Date.now()
    };

    try {
        if (fs.existsSync(userContext.sessionFile)) {
            const read = JSON.parse(fs.readFileSync(userContext.sessionFile, 'utf8'));
            sess = { ...sess, ...read };
        }
    } catch (err) {
        console.warn(`[getUserSession] Error reading ${userContext.sessionFile}:`, err.message);
    }

    if (!sess.history) sess.history = [];
    if (sess.history.length > 80) sess.history = sess.history.slice(-80);
    return sess;
}

function saveUserSession(userContext, sessionObj) {
    try {
        fs.writeFileSync(userContext.sessionFile, JSON.stringify(sessionObj, null, 2));
    } catch (err) {
        console.warn(`[saveUserSession] Error saving ${userContext.sessionFile}:`, err.message);
    }
}

function migrateOwnerIfPresent(ownerId = '7948712917') {
    const ctx = getUserContext(ownerId);
    const tokenDest = path.join(ctx.userHome, '.gemini/antigravity-cli/antigravity-oauth-token');

    if (!fs.existsSync(tokenDest)) {
        const candidateTokens = [
            path.join(HOME, '.gemini/antigravity-cli/antigravity-oauth-token'),
            '/home/container/.gemini/antigravity-cli/antigravity-oauth-token'
        ];
        for (const cand of candidateTokens) {
            if (fs.existsSync(cand)) {
                try {
                    fs.mkdirSync(path.dirname(tokenDest), { recursive: true });
                    fs.copyFileSync(cand, tokenDest);
                    break;
                } catch (e) {}
            }
        }
    }

    const oldAccountsFile = path.join(DATA_DIR, 'accounts.json');
    if (fs.existsSync(oldAccountsFile) && !fs.existsSync(ctx.accountsFile)) {
        try {
            fs.copyFileSync(oldAccountsFile, ctx.accountsFile);
        } catch {}
    }

    const oldSessionsFile = path.join(DATA_DIR, 'sessions.json');
    if (fs.existsSync(oldSessionsFile) && !fs.existsSync(ctx.sessionFile)) {
        try {
            const allSess = JSON.parse(fs.readFileSync(oldSessionsFile, 'utf8'));
            if (allSess[ownerId]) {
                saveUserSession(ctx, allSess[ownerId]);
            }
        } catch {}
    }

    const oldWorkspaceDir = path.resolve(__dirname, '../workspace', ownerId);
    if (fs.existsSync(oldWorkspaceDir) && fs.readdirSync(ctx.workspaceDir).length === 0) {
        try {
            fs.cpSync(oldWorkspaceDir, ctx.workspaceDir, { recursive: true });
        } catch {}
    }

    const ghSrc = path.join(HOME, '.config/gh');
    const ghDest = path.join(ctx.userHome, '.config/gh');
    if (fs.existsSync(ghSrc) && !fs.existsSync(ghDest)) {
        try {
            fs.cpSync(ghSrc, ghDest, { recursive: true });
        } catch {}
    }

    const vcSrc = path.join(HOME, '.config/com.vercel.cli');
    const vcDest = path.join(ctx.userHome, '.config/com.vercel.cli');
    if (fs.existsSync(vcSrc) && !fs.existsSync(vcDest)) {
        try {
            fs.cpSync(vcSrc, vcDest, { recursive: true });
        } catch {}
    }
}

function getAllUserIds() {
    try {
        if (!fs.existsSync(USERS_ROOT)) return [];
        return fs
            .readdirSync(USERS_ROOT, { withFileTypes: true })
            .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
            .map((e) => e.name);
    } catch (err) {
        console.warn('[getAllUserIds] error:', err.message);
        return [];
    }
}

module.exports = {
    getUserContext,
    getUserSession,
    saveUserSession,
    migrateOwnerIfPresent,
    getAllUserIds,
    installDefaultSkills,
    USERS_ROOT
};
