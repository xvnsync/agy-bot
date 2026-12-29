'use strict';

const TIER_RANK = {
    low: 0,
    medium: 1,
    high: 2,
    xhigh: 3
};

const TIER_SUFFIX = new RegExp(`-(${Object.keys(TIER_RANK).join('|')})$`, 'i');

function sortModelIds(models) {
    const list = Array.isArray(models) ? models : [];

    return [...list].sort((a, b) => {
        const matchA = TIER_SUFFIX.exec(a);
        const matchB = TIER_SUFFIX.exec(b);
        const baseA = matchA ? a.slice(0, -matchA[0].length) : a;
        const baseB = matchB ? b.slice(0, -matchB[0].length) : b;

        if (baseA !== baseB) {
            return baseA.localeCompare(baseB, undefined, { numeric: true, sensitivity: 'base' });
        }

        const rankA = matchA ? TIER_RANK[matchA[1].toLowerCase()] : -1;
        const rankB = matchB ? TIER_RANK[matchB[1].toLowerCase()] : -1;
        if (rankA !== rankB) return rankA - rankB;

        return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });
}

function hasEmbeddedEffort(modelId) {
    return TIER_SUFFIX.test(String(modelId || ''));
}

module.exports = { sortModelIds, hasEmbeddedEffort };
