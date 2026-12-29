'use strict';

const ANSI = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    cyan: '\x1b[36m',
    magenta: '\x1b[35m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    gray: '\x1b[90m'
};

function info(...args) {
    console.log(...args);
}

function warn(...args) {
    console.warn(...args);
}

function error(...args) {
    console.error(...args);
}

function printBanner(me, ver, options) {
    const ascii = String.raw`
   ___   ______ __  __ _    __ _____  __
  /   | / ____/ \ \/ /| |  / // ____// /
 / /| |/ / __    \  / | | / // __/  / /
/ ___ / /_/ /    / /  | |/ // /___ / /___
/_/  |_\____/   /_/   |___//_____//_____/  `;
    const modeStr = options.isPublic
        ? `${ANSI.green}Public${ANSI.reset}`
        : `${ANSI.yellow}Private${ANSI.reset}`;
    info(ANSI.cyan + ANSI.bold + ascii + ANSI.reset);
    info(ANSI.magenta + ANSI.bold + '       AGYVEL — Telegram Antigravity Bot' + ANSI.reset);
    info(ANSI.gray + '────────────────────────────────────────────────────' + ANSI.reset);
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Bot Name   ' +
            ANSI.reset +
            ': ' +
            ANSI.bold +
            `${options.botName} (@${me.username})` +
            ANSI.reset
    );
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Agy CLI    ' +
            ANSI.reset +
            ': ' +
            ANSI.green +
            `v${ver.version || 'unknown'}` +
            ANSI.reset
    );
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Model      ' +
            ANSI.reset +
            ': ' +
            ANSI.yellow +
            options.defaultModel +
            ANSI.reset
    );
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Access     ' +
            ANSI.reset +
            ': ' +
            modeStr +
            ANSI.gray +
            (options.isPublic ? ' (Semua orang)' : ` (${options.allowedCount} Whitelist)`) +
            ANSI.reset
    );
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Watermark  ' +
            ANSI.reset +
            ': ' +
            (options.watermark
                ? ANSI.dim + options.watermark + ANSI.reset
                : ANSI.gray + '(Nonaktif)' + ANSI.reset)
    );
    info(
        ANSI.gray +
            ' • ' +
            ANSI.cyan +
            'Status     ' +
            ANSI.reset +
            ': ' +
            ANSI.green +
            ANSI.bold +
            'Online & Ready!' +
            ANSI.reset
    );
    info(ANSI.gray + '────────────────────────────────────────────────────' + ANSI.reset);
}

module.exports = {
    ANSI,
    info,
    warn,
    error,
    printBanner
};
