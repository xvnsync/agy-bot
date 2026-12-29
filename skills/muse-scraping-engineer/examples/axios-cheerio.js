'use strict';

const axios = require('axios');
const cheerio = require('cheerio');

const creator = "XvnSynC - t.me/luyatiem";

async function scrapePage(targetUrl) {
    try {
        const url = new URL(targetUrl);
        const response = await axios.get(url.href, {
            timeout: 15000,
            maxRedirects: 5,
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; ResearchBot/1.0)'
            }
        });

        const $ = cheerio.load(response.data);
        const title = $('title').first().text().trim() || null;

        return {
            creator,
            status: true,
            result: {
                title,
                url: response.request?.res?.responseUrl || url.href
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
    scrapePage
};
