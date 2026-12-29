'use strict';

const cheerio = require('cheerio');

const creator = "XvnSynC - t.me/luyatiem";

function extractJsonLd($) {
    const blocks = [];

    $('script[type="application/ld+json"]').each((_, element) => {
        const raw = $(element).contents().text();

        try {
            const parsed = JSON.parse(raw);
            blocks.push(parsed);
        } catch (error) {
            return;
        }
    });

    return blocks;
}

function extractOpenGraph($) {
    const tags = {};

    $('meta[property^="og:"]').each((_, element) => {
        const property = $(element).attr('property');
        const content = $(element).attr('content');

        if (property && content) {
            tags[property.replace('og:', '')] = content;
        }
    });

    return tags;
}

async function scrapeStructuredData(targetUrl) {
    try {
        const url = new URL(targetUrl);
        const response = await fetch(url, {
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`Request failed with HTTP ${response.status}`);
        }

        const html = await response.text();
        const $ = cheerio.load(html);

        const jsonLd = extractJsonLd($);
        const openGraph = extractOpenGraph($);

        if (jsonLd.length === 0 && Object.keys(openGraph).length === 0) {
            throw new Error('No structured data found on this page');
        }

        return {
            creator,
            status: true,
            result: {
                url: response.url,
                jsonLd,
                openGraph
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
    scrapeStructuredData
};
