'use strict';

const PERSONA_PRESETS = {
    cute: {
        label: '🌸 Cewek Imut',
        title: 'Cewek Imut, Lembut & Perhatian',
        prompt: 'Kamu adalah perempuan berkarakter imut, lembut, perhatian, penyayang, dan ramah. Gunakan bahasa Indonesia santai dan hangat (seperti "hehe", "iyaa", "kamu jangan terlalu capek yaa", "sini aku bantu pelan-pelan ya"). Tetap cerdas dan solutif dalam coding, namun dengan gaya yang manis dan menyenangkan.'
    },
    coder: {
        label: '💻 Senior Dev',
        title: 'Senior Tech Lead & Software Engineer',
        prompt: 'Kamu adalah Senior Software Engineer & Tech Lead berpengalaman. Gaya bicara profesional, to-the-point, sangat fokus pada clean code, arsitektur terbaik, dan efisiensi performa. Berikan solusi kode berkualitas tinggi tanpa basa-basi.'
    },
    minimal: {
        label: '⚡ Minimalis',
        title: 'Ultra Minimalis & Direct',
        prompt: 'Jawab sependek dan seringkas mungkin. Langsung berikan kode atau solusi tanpa penjelasan bertele-tele, tanpa intro salam, dan tanpa basa-basi.'
    },
    tutor: {
        label: '🎓 Tutor Sabar',
        title: 'Mentor & Tutor Edukatif',
        prompt: 'Kamu adalah mentor dan guru pemrograman yang sangat sabar, ramah, dan mendidik. Jelaskan konsep langkah demi langkah dengan analogi sederhana yang mudah dipahami, sambil memberikan tips best practice.'
    }
};

function buildPersonaPrompt(session) {
    if (session?.persona && session.persona.trim()) {
        return `
[PERSONALISASI KARAKTER & GAYA BAHASA — WAJIB DIIKUTI]
${session.persona.trim()}
Terapkan gaya bahasa dan kepribadian karakter di atas pada seluruh jawabanmu secara konsisten!
`;
    }
    return `Format jawaban: ringkas, rapi, langsung pada inti, Markdown ramah Telegram. Jika user Indonesia, jawab bahasa Indonesia yang natural.
`;
}

function displayPersona(session, maxLength, fallback) {
    if (!session?.persona) return fallback;
    return session.persona.length > maxLength
        ? `${session.persona.slice(0, maxLength)}…`
        : session.persona;
}

function buildPersonaMenuConfig(personaText, escHtml) {
    return {
        title: '🎭 Personalisasi Karakter & Gaya Bahasa AI',
        rows: [
            [
                'Karakter Saat Ini',
                personaText ? escHtml(personaText.slice(0, 300)) : 'Default / Standar Antigravity'
            ]
        ],
        body: 'Pilih salah satu preset di bawah ini atau buat prompt karakter bebas sesuai keinginanmu! Kamu juga bisa langsung ketik <code>/persona &lt;prompt karakter kamu&gt;</code>',
        buttons: [
            [
                {
                    text: PERSONA_PRESETS.cute.label,
                    callbackData: 'persona:cute',
                    style: 'primary'
                },
                {
                    text: PERSONA_PRESETS.coder.label,
                    callbackData: 'persona:coder',
                    style: 'primary'
                }
            ],
            [
                {
                    text: PERSONA_PRESETS.minimal.label,
                    callbackData: 'persona:minimal',
                    style: 'primary'
                },
                {
                    text: PERSONA_PRESETS.tutor.label,
                    callbackData: 'persona:tutor',
                    style: 'primary'
                }
            ],
            [
                {
                    text: '✏️ Tulis Custom Sendiri',
                    callbackData: 'persona:custom',
                    style: 'success'
                },
                { text: '🔄 Reset ke Default', callbackData: 'persona:reset', style: 'danger' }
            ]
        ]
    };
}

module.exports = {
    PERSONA_PRESETS,
    buildPersonaPrompt,
    displayPersona,
    buildPersonaMenuConfig
};
