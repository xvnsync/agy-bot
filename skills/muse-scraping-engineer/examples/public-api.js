'use strict';

const creator = "XvnSynC - t.me/luyatiem";

async function scrapeApi(targetUrl) {
    try {
        const url = new URL(targetUrl);
        const response = await fetch(url, {
            headers: {
                'Accept': 'application/json'
            },
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`API returned HTTP ${response.status}`);
        }

        const contentType = response.headers.get('content-type') || '';

        if (!contentType.includes('application/json')) {
            throw new Error('Expected a JSON response');
        }

        const data = await response.json();

        return {
            creator,
            status: true,
            result: data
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
    scrapeApi
};
