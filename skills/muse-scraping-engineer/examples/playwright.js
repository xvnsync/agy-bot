'use strict';

const { chromium } = require('playwright');

const creator = "XvnSynC - t.me/luyatiem";

async function scrapeRenderedPage(targetUrl) {
    let browser;

    try {
        const url = new URL(targetUrl);
        browser = await chromium.launch({ headless: true });

        const page = await browser.newPage();
        await page.goto(url.href, {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });

        const title = await page.title();

        return {
            creator,
            status: true,
            result: {
                title,
                url: page.url()
            }
        };
    } catch (error) {
        return {
            creator,
            status: false,
            message: error.message
        };
    } finally {
        if (browser) {
            await browser.close();
        }
    }
}

module.exports = {
    scrapeRenderedPage
};
