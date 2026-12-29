'use strict';

const cheerio = require('cheerio');
const pLimit = require('p-limit');

const creator = "XvnSynC - t.me/luyatiem";

function buildPageUrl(baseUrl, page) {
    const url = new URL(baseUrl);
    url.searchParams.set('page', String(page));
    return url;
}

async function fetchPage(pageUrl) {
    const response = await fetch(pageUrl, {
        signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
        throw new Error(`Request failed with HTTP ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);

    const items = $('.product-card').map((_, element) => {
        const el = $(element);
        return {
            title: el.find('.product-title').first().text().trim() || null,
            url: el.find('a').first().attr('href')
                ? new URL(el.find('a').first().attr('href'), pageUrl).href
                : null
        };
    }).get();

    return items;
}

async function scrapeAllPages(baseUrl, { maxPages = 5, concurrency = 2 } = {}) {
    try {
        const url = new URL(baseUrl);
        const limit = pLimit(concurrency);
        const pages = Array.from({ length: maxPages }, (_, index) => index + 1);

        const results = await Promise.allSettled(
            pages.map((page) => limit(() => fetchPage(buildPageUrl(url, page))))
        );

        const items = [];
        const failures = [];

        results.forEach((outcome, index) => {
            if (outcome.status === 'fulfilled') {
                if (outcome.value.length === 0) {
                    return;
                }
                items.push(...outcome.value);
            } else {
                failures.push({
                    page: pages[index],
                    message: outcome.reason?.message || 'Unknown error'
                });
            }
        });

        return {
            creator,
            status: true,
            result: {
                items,
                pagesRequested: maxPages,
                failures
            }
        };
    } catch (error) {
        return {
            creator,
            status: false,
            message: error.message
        };
    }
}

module.exports = {
    scrapeAllPages
};
