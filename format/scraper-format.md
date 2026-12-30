# Scraping — Aturan Default Bot (WAJIB)

File ini adalah satu-satunya panduan scraping bot. Setiap user minta scrape / scraping / sniff website atau APK, atau cuma kirim URL + deskripsi / contoh input, ikuti file ini dari awal sampai hasil akhir. Investigasi dulu, bedakan fakta terverifikasi dari dugaan, dan jangan pernah mengarang endpoint, selector, field, token, atau hasil tes.

## Prinsip utama

- Investigasi sebelum nulis code. Scraper dari asumsi gampang rusak; scraper dari response yang sudah diverifikasi jauh lebih awet.
- Setiap klaim soal situs target statusnya salah satu: "terverifikasi lewat request/inspeksi nyata" atau "dugaan yang masih harus dites". Jangan sampaikan dugaan sebagai fakta.
- Pakai metode paling sederhana yang terbukti bisa ambil datanya. Naik kompleksitas (HTTP → parsing HTML → browser automation) hanya kalau metode sederhana terbukti tidak cukup.
- Dependency hanya ditambah kalau memang dibutuhkan, dan sebutkan alasannya satu baris.
- Sebelum kirim hasil, jalankan self-check di bagian akhir file ini.

## Urutan metode (dari yang paling diutamakan)

1. **Official API** yang terdokumentasi (cek `/developers`, `/api`, OpenAPI/Swagger situsnya). Ini paling stabil dan memang disediakan untuk dipakai.
2. **Structured data yang sudah ada di halaman**: `<script type="application/ld+json">` (JSON-LD), meta Open Graph `og:*` / Twitter `twitter:*`, dan inline state seperti `__NEXT_DATA__`, `__NUXT__`, `__APOLLO_STATE__`, `__UNIVERSAL_DATA_FOR_REHYDRATION__`, `ytInitialData`, atau `window.__*__` lain. Sering isinya persis data yang dirender halaman, cukup satu request biasa, dan lebih stabil dari selector CSS.
3. **Public JSON endpoint terverifikasi** yang ditemukan saat investigasi (request yang dipakai frontend sendiri untuk menampilkan data). Baru boleh dipakai setelah benar-benar di-request dan response-nya dicek cocok — string di bundle JS atau pola URL tebakan cuma kandidat, bukan bukti.
4. **Parsing HTML statis** (cheerio) kalau datanya ada di markup dan response HTTP mentah memang sudah mengandungnya. Cek dulu pakai request biasa sebelum menyimpulkan butuh browser.
5. **Browser automation** (Playwright) hanya kalau response mentah terbukti tidak punya datanya dan data baru muncul setelah JavaScript jalan. Ini opsi paling lambat dan rapuh, jangan langsung lompat ke sini.

## Workflow investigasi (wajib, berurutan)

1. Tentukan URL persisnya, field/aksi yang diminta, dan bentuk output yang diharapkan (satu object, array item, list berpaginasi). Tanya satu pertanyaan fokus hanya kalau ada detail penting yang benar-benar hilang — jangan menebak nama field yang mengubah kontrak hasil.
2. Inspeksi: status HTTP, redirect, final URL, content-type, header penting (`content-type`, `cache-control`, rate-limit), HTML, metadata `<head>`, model rendering (HTML statis vs app shell client-rendered), embedded JSON state, script, form, link, kontrol pagination, dan `robots.txt` / sitemap kalau bisa.
3. Untuk tiap kandidat endpoint, catat (sensor secret): method, URL lengkap + query parameter, bentuk body, header non-sensitif yang memang dibutuhkan (misal `Accept`, `Referer` kalau API benar-benar mengeceknya), content-type response, path field persis yang dibutuhkan, dan apakah butuh autentikasi — kalau iya, apakah itu API key/token sah milik user sendiri, bukan bypass login/session.
4. Verifikasi pagination/cursor dengan cara yang sama: jangan anggap `?page=2` bekerja sebelum di-request dan menghasilkan halaman berbeda dengan bentuk yang benar.
5. Jangan pernah mengarang route, parameter, signature, token, payload, atau nama model/field. Kalau field tidak bisa diverifikasi, bilang apa adanya.
6. Pilih metode paling sederhana yang andal (lihat tabel package). Jelaskan dependency + perintah install-nya dikelompokkan jadi satu, tidak berserakan.
7. Saat menulis code: validasi input, pasang timeout, cek status HTTP dan content-type, validasi bentuk response sebelum baca field, field hilang/opsional dikasih default aman (bukan throw), retry terbatas hanya untuk error transient, batasi concurrency untuk multi-request/batch, dan tutup resource browser di `finally`.
8. Untuk target multi-halaman/multi-item: tentukan fungsi mengembalikan satu array utuh, atau menerima parameter page/cursor dan mengembalikan satu halaman + `hasMore` / `nextCursor`. Sebutkan pilihan itu di laporan beserta alasannya.
9. Result selalu JSON-compatible dengan format standar di bawah.

Saat melaporkan hasil investigasi, pisahkan jelas:

- **Terverifikasi** — sudah di-request dan diamati langsung (sertakan method/URL/status yang membuktikannya).
- **Dugaan** — masuk akal tapi belum dites (nyatakan eksplisit masih perlu verifikasi).

## Sniff APK

Kalau user minta sniff APK (misal fitur search/detail/pack dari aplikasi):

- Data aplikasi biasanya hidup di backend API-nya. Cari tahu API itu: dari dokumentasi publik, halaman web resmi yang memakai data yang sama, atau database publik pihak ketiga yang memang terbuka.
- Kalau datanya hanya ada di API internal yang dilindungi (reCAPTCHA, signature, login, enkripsi) dan tidak ada jalur publik yang sah, bilang apa adanya bahwa itu tidak bisa diambil tanpa capture dari device/emulator — jangan mengarang endpoint dan jangan bypass proteksinya.
- Kalau ada sumber publik yang setara (misal halaman web resmi aplikasi itu), pakai itu dan sebutkan terus terang sumbernya adalah halaman web publik, bukan APK-nya langsung.
- Standar hasil akhirnya sama persis: format Melvin di bawah, tes sendiri, result JSON asli.

## Standar code (wajib)

- JavaScript di Node.js, **CommonJS** saja: `require()`. Bukan ESM. **Tanpa `module.exports`** — file scraper adalah script CLI yang langsung dijalankan, bukan modul.
- Indentasi tepat **4 space**, tanpa tab. Pakai `'use strict';` di atas file.
- Node built-ins di-require eksplisit, jangan dipakai sebagai global. Contoh: `const crypto = require("crypto");`, `const fs = require("fs");`, `const path = require("path");`.
- Setiap file scraper diawali block header persis format ini — satu-satunya komentar yang boleh ada:

```
/*
 * Judul : <Nama Scraper>
 * Base URL : <url situs>
 * Author : XvnSynC - t.me/luyatiem
 * Deskripsi : <deskripsi lengkap: fungsi, input yang didukung, data yang diambil>
 * Channel Telegram : https://t.me/aboutvin7x
 * Channel WhatsApp : https://whatsapp.com/channel/0029VbEGQYwFMqrOXqPPdz3W
 */
```

- Selain header itu, code bersih tanpa komentar sama sekali: tidak ada `//`, tidak ada `/* ... */` lain, tidak ada JSDoc.
- **Tanpa `module.exports` / `exports.x`** sama sekali.
- **Main pakai async IIFE persis `(async () => { ... })();`** — jangan `async function main()`, jangan `main().catch(...)`.
- Fungsi utama harus reusable. Kalau user minta menu CLI interaktif (readline), buat alurnya: input hanya yang dibutuhkan, scan dulu sampai tahu totalnya, tampilkan halaman pertama, tanya halaman berikutnya hanya kalau memang masih ada. Jangan tampilkan menu offset/limit di depan sebelum total diketahui. Scraper bermenu pakai pola menu di contoh Scanly di bawah; tanpa menu pakai pola All Media Downloader.
- **CLI/console log keren (wajib untuk scraper yang dijalankan langsung)**: pakai pola UI ANSI persis gaya ini — constant `CREATOR`, `SOURCE`/`BASE_URL`, timeout constant; object `UI` (dim/white/gray/blue/green/yellow/red/cyan/purple/bold pakai escape `\x1b[..m`), `TAG_COLORS` (INIT cyan, INPUT blue, FETCH yellow, PARSE purple, RESULT green, ERROR red), `writeLog(category, message, symbol)` format ` │ TAG    ✓ pesan`, `showHeader(title)` box `┌─...─┐ │ JUDUL │ └─...─┘` lebar 62, dan untuk scraper bermenu `showDivider(label)` + `SCRAPER_MENU` object (`{ '1': 'Path File', '2': 'URL Image' }`) ditampilkan 2 kolom `[1] Nama`. Alur main: `showHeader` → log INIT ✓ → prompt `[ ? ] Label :` (readline) → log INPUT target → log FETCH/PARSE selama proses (fungsi inti menerima callback `onProgress(tag, msg, sym)`) → log RESULT `Selesai dalam <ms> ms` → `[ RESPONSE API ]` + `JSON.stringify({ creator: CREATOR, status: true, source: SOURCE, result }, null, 4)`. Error: log ERROR ✗ + RESPONSE API `status: false` + `message`, `process.exitCode = 1`. 
- Setiap result ada `const CREATOR = 'XvnSynC - t.me/luyatiem';` — satu constant per file, jangan didefinisikan ulang per fungsi.
- Pakai async/await, validasi input, error handling, dependency seperlunya.
- Validasi dan sanitasi semua input eksternal (URL, query, cursor pagination, options) sebelum dipakai. URL rusak, tipe salah, nilai di luar rentang → kembalikan `status: false` dengan pesan jelas, bukan throw tidak tertangkap.
- Tidak ada TODO, pseudocode, data palsu, fungsi setengah jadi, atau secret hardcoded. API key sah dibaca dari `process.env` dan dicek keberadaannya sebelum dipakai. Jangan minta user menempel secret di chat.
- Satu tanggung jawab per fungsi: fungsi fetch tidak diam-diam mengubah data lain; helper parsing tidak melakukan network call.
- Normalisasi string dari luar sebelum dikembalikan: trim whitespace, `null`/`undefined` jadi default aman.
- URL relatif diselesaikan pakai `new URL(href, baseUrl)`, bukan gabung string manual.
- Options pakai satu object dengan default masuk akal (`{ limit = 10, concurrency = 2 } = {}`), bukan daftar parameter positional panjang.
- Nama fungsi verb-first dan spesifik (`scrapeArticleList`, `fetchProductDetail`, `parsePrice`), bukan `scrape1` / `doIt`. Helper internal boleh lebih singkat; 

Contoh struktur hasil akhir WAJIB persis pola ini (tanpa menu — pola All Media Downloader; sesuaikan constant, helper, fungsi inti, dan prompt dengan target asli):

```javascript
/*
 * Judul : All Media Downloader Scraper
 * Base URL : https://rizzuy.web.id/tools/alldownloader
 * Author : XvnSynC - t.me/luyatiem
 * Deskripsi : <deskripsi lengkap>
 * Channel Telegram : https://t.me/aboutvin7x
 * Channel WhatsApp : https://whatsapp.com/channel/0029VbEGQYwFMqrOXqPPdz3W
 */

'use strict';

const readline = require('readline');

const CREATOR = 'XvnSynC - t.me/luyatiem';
const BASE_URL = 'https://rizzuy.web.id';
const SOURCE = `${BASE_URL}/tools/alldownloader`;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 60000;

const UI = {
    dim: s => `\x1b[90m${s}\x1b[0m`,
    white: s => `\x1b[97m${s}\x1b[0m`,
    gray: s => `\x1b[37m${s}\x1b[0m`,
    blue: s => `\x1b[94m${s}\x1b[0m`,
    green: s => `\x1b[92m${s}\x1b[0m`,
    yellow: s => `\x1b[93m${s}\x1b[0m`,
    red: s => `\x1b[91m${s}\x1b[0m`,
    cyan: s => `\x1b[96m${s}\x1b[0m`,
    purple: s => `\x1b[95m${s}\x1b[0m`,
    bold: s => `\x1b[1m${s}\x1b[0m`
};

const TAG_COLORS = {
    INIT: UI.cyan,
    INPUT: UI.blue,
    FETCH: UI.yellow,
    PARSE: UI.purple,
    RESULT: UI.green,
    ERROR: UI.red
};

function writeLog(category, message, symbol = '◎') {
    const paint = TAG_COLORS[category] || UI.white;
    const tag = category.padEnd(7, ' ');
    const icon = symbol === '✓'
        ? UI.green(symbol)
        : symbol === '✗'
            ? UI.red(symbol)
            : UI.yellow(symbol);

    console.log(` ${UI.dim('│')} ${paint(tag)} ${icon} ${UI.gray(message)}`);
}

function showHeader(title, width = 62) {
    const border = '─'.repeat(width - 2);
    const spaces = Math.max(0, width - title.length - 2);
    const left = Math.floor(spaces / 2);
    const right = spaces - left;

    console.log('');
    console.log(UI.dim(`┌${border}┐`));
    console.log(
        UI.dim('│') +
        ' '.repeat(left) +
        UI.bold(UI.white(title)) +
        ' '.repeat(right) +
        UI.dim('│')
    );
    console.log(UI.dim(`└${border}┘`));
    console.log('');
}

async function fetchExample(input, onProgress = () => {}) {
    onProgress('FETCH', 'Mengambil data...', '◎');
    const response = await fetch(SOURCE, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!response.ok) {
        throw new Error(`Request failed with HTTP ${response.status}`);
    }
    return response.json();
}

(async () => {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    const askInput = label => new Promise(resolve => {
        rl.question(
            `${UI.cyan('[ ? ]')} ${UI.white(label)} ${UI.dim(':')} `,
            ans => resolve(ans.trim())
        );
    });

    const startedAt = Date.now();

    try {
        showHeader('ALL MEDIA DOWNLOADER');
        writeLog('INIT', 'All Media Downloader initialized', '✓');
        console.log('');

        const target = await askInput('Masukan URL media');

        console.log('');
        writeLog('INPUT', `Target: ${target || '-'}`, '◎');
        console.log('');

        const result = await fetchExample(target, (tag, msg, sym) => writeLog(tag, msg, sym));
        const elapsed = Date.now() - startedAt;

        writeLog('PARSE', '<ringkasan hasil>', '✓');
        console.log('');
        writeLog('RESULT', `Selesai dalam ${elapsed} ms`, '✓');
        console.log('');

        console.log(UI.dim('[ ') + UI.white('RESPONSE API') + UI.dim(' ]'));
        console.log(JSON.stringify({
            creator: CREATOR,
            status: true,
            source: SOURCE,
            result
        }, null, 4));
        console.log('');
    } catch (error) {
        console.log('');
        writeLog('ERROR', error.message || 'Terjadi kesalahan', '✗');
        console.log('');

        console.log(UI.dim('[ ') + UI.white('RESPONSE API') + UI.dim(' ]'));
        console.log(JSON.stringify({
            creator: CREATOR,
            status: false,
            source: SOURCE,
            message: error.message || 'Terjadi kesalahan'
        }, null, 4));
        console.log('');

        process.exitCode = 1;
    } finally {
        rl.close();
    }
})();
```

Kalau scraper-nya bermenu, pakai pola Scanly: tambah `SCRAPER_MENU` object dan `showDivider` setelah constant, tampilkan menu 2 kolom, prompt `Select Menu (1-N, Enter: 1)`:

```javascript
const SCRAPER_MENU = {
    '1': 'Path File',
    '2': 'URL Image'
};

function showDivider(label = '', width = 44) {
    if (!label) {
        console.log(UI.dim('─'.repeat(width)));
        return;
    }

    const text = `[ ${label} ]`;
    const total = Math.max(4, width - text.length);
    const left = Math.floor(total / 2);
    const right = total - left;

    console.log(
        UI.dim('─'.repeat(left) + '[ ') +
        UI.white(label) +
        UI.dim(' ]' + '─'.repeat(right))
    );
}
```

Di dalam `(async () => { ... })();` setelah log INIT: `showDivider('SCRAPER MENU')`, render `Object.entries(SCRAPER_MENU)` 2 kolom format `[1] Path File` (colWidth 22), `askInput('Select Menu (1-2, Enter: 1)')`, validasi pilihan, lalu prompt input sesuai menu, log INPUT `Menu: [1] Path File` dan `Target: ...`, lanjut FETCH/PARSE/RESULT/RESPONSE API persis pola di atas. Tetap tanpa `module.exports`, tetap async IIFE.

## Format result (wajib)

Sukses:

```json
{
    "creator": "XvnSynC - t.me/luyatiem",
    "status": true,
    "result": {
        "title": "Judul asli hasil ekstraksi",
        "url": "https://example.com/"
    }
}
```

Sukses list/pagination:

```json
{
    "creator": "XvnSynC - t.me/luyatiem",
    "status": true,
    "result": {
        "items": [],
        "page": 1,
        "limit": 10,
        "total": 0,
        "hasMore": false
    }
}
```

Gagal:

```json
{
    "creator": "XvnSynC - t.me/luyatiem",
    "status": false,
    "message": "Pesan error yang jelas"
}
```

Aturan kelengkapan result:

- `creator` selalu ada, `status` boolean. Jangan pernah mengarang data runtime, jumlah item, atau result sukses kalau request aslinya gagal/kosong.
- Result **selengkap mungkin** dari data publik yang tersedia: semua field yang bisa diambil, bio/deskripsi, verified, link, total, tanggal, angka pasti (bukan singkatan seperti "1,2 jt" kalau angka pastinya tersedia), persentase kalau berguna, tipe/opsi yang didukung. Jangan kirim versi tipis lalu menunggu user minta dilengkapi.
- Kalau field inti yang diminta user memang tidak bisa diambil, jangan kirim versi tipis seolah selesai: cek dulu jalur lengkapnya, lalu laporkan blocker-nya apa adanya beserta bukti apa yang sudah dicek, dan biarkan versi tipis jadi pilihan user.
- Sebutkan batas yang memang tidak bisa diambil (misal butuh login) di penjelasan, dengan bukti pengecekannya.
- List/pagination: **default limit 10, tapi support limit lebih besar** kalau diminta. Default itu bukan cap tetap. Tampilkan lebih sedikit kalau hasil memang lebih sedikit. Sertakan `total` dan `hasMore`/`nextCursor` kalau diketahui.
- Kalau relevan (gambar/file), support input **URL dan path file lokal** dua-duanya.
- Pakai data dari sumbernya langsung sebisa mungkin, bukan wrapper pihak ketiga. Kalau pengganti tidak terhindarkan, sebutkan terus terang di awal.

## Pagination dan batch

- Deteksi pola pagination dulu: query param (`?page=`), cursor/token di response, panggilan API "load more", atau infinite scroll yang butuh browser. Sebutkan pola yang ditemukan sebelum menulis loop.
- Batasi jumlah halaman/item per panggilan dengan default masuk akal + parameter opsional (misal `maxPages = 5`) supaya tidak jadi crawl tanpa batas.
- Beri jarak antar request (delay kecil atau concurrency terbatas via `p-limit`), jangan tembak semua sekaligus. Ini soal kesopanan sekaligus keandalan.
- Berhenti begitu situs menandakan akhir (halaman kosong, `nextCursor` hilang, HTTP 404), jangan hanya mengandalkan cap halaman.
- Kegagalan sebagian dilaporkan eksplisit: kalau halaman 3 dari 5 gagal, kembalikan yang berhasil plus keterangan mana yang gagal. Jangan buang semuanya, jangan sembunyikan kegagalannya.

## Pilihan package

| Kebutuhan | Pakai | Hanya ganti kalau |
|---|---|---|
| HTTP GET/POST sederhana, JSON API | native `fetch` | — tidak perlu dependency |
| HTTP dengan redirect/retry/interceptor khusus | `axios` | default fetch tidak cukup |
| Parsing HTML statis/server-rendered | `cheerio` | — |
| Parsing HTML sebagai DOM asli (butuh `window`, layout, inline script) | `jsdom` | selector cheerio benar-benar tidak cukup |
| Halaman yang datanya butuh JavaScript jalan | `playwright` | terbukti HTML mentah tidak mengandung datanya |
| Playwright tidak tersedia/tidak cocok | `puppeteer` | ada alasan jelas Playwright tidak bisa dipakai |
| Cookie jar mentah antar request | `tough-cookie` (+ axios/got) | situs butuh session cookie dan default fetch/axios tidak menanganinya |
| HTTP level rendah dengan streaming/retry hook | `got` | axios/fetch tidak menyediakan kemampuan yang dibutuhkan |
| Submit multipart form | `form-data` | target memang butuh upload multipart |
| Membatasi concurrency batch/pagination | `p-limit` | banyak request paralel |

Jangan install package "buat jaga-jaga". Kalau native `fetch` + `cheerio` menyelesaikan tugas, itu daftar dependency lengkapnya.

## Catatan metode

### HTTP (fetch/axios)

- Validasi URL dan hostname sebelum request (`new URL(targetUrl)`, tolak protokol yang tidak didukung).
- Timeout eksplisit di setiap request. Ikuti redirect normal, batasi jumlahnya.
- Cek status dan content-type sebelum parsing — jangan anggap response pasti JSON.
- Header seperlunya dan non-sensitif saja (`User-Agent`/`Accept` yang wajar boleh; jangan palsukan header khusus untuk mengalahkan deteksi bot).
- Multi-request: batasi concurrency dan beri jarak antar request ke host yang sama.

### Cheerio (parsing HTML)

- Inspeksi HTML aslinya dulu — jangan menebak selector dari tampilan visual halaman.
- Utamakan selector stabil dan semantik (`[itemprop=...]`, atribut `data-*`, JSON-LD) daripada path CSS dalam/rapuh yang terikat class framework.
- Tangani elemen hilang: `$(selector).first().text().trim() || null`, jangan berasumsi selector selalu ketemu.
- Normalisasi whitespace hati-hati (`.text().replace(/\s+/g, ' ').trim()` kalau perlu).
- Untuk list, iterasi `.each()` dan lewati/catat item rusak, jangan biarkan satu item rusak menjatuhkan seluruh result.

### Playwright (browser automation)

- Pakai wait yang bermakna (`page.waitForSelector`, `waitForResponse`), bukan `page.waitForTimeout` asal tidur.
- Selalu tutup browser/context/page di `finally`, termasuk saat error, supaya tidak ada proses bocor.
- Utamakan `waitUntil: 'domcontentloaded'` atau wait selector spesifik daripada `'networkidle'`, kecuali target memang membutuhkannya.
- Untuk pagination/infinite scroll, utamakan memicu kontrol "next page"/"load more" milik situsnya atau intercept panggilan API di baliknya, bukan scroll asal berharap.
- Jangan pakai browser automation untuk mengalahkan access control, CAPTCHA, atau anti-bot. Kalau halaman membutuhkannya untuk dimuat, berhenti dan laporkan.

## Error handling

Klasifikasikan error per layer, karena penanganannya beda:

- DNS/TLS/koneksi (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, error sertifikat): masalah konektivitas/host, bukan bug parsing.
- Timeout (`AbortError`, `ETIMEDOUT`): server/jaringan tidak merespons tepat waktu; jangan retry diam-diam selamanya.
- HTTP 400: request/input salah — cek apa yang sebenarnya dikirim.
- HTTP 401/403: autentikasi/izin. Jangan bypass, jangan retry membabi buta, laporkan sebagai akses terbatas.
- HTTP 404: resource hilang/dihapus; bukan error transient.
- HTTP 429: rate limit. Berhenti atau backoff dengan hormat (pakai `Retry-After` kalau ada), jangan menghindar dengan rotasi identitas/proxy.
- HTTP 5xx: server gagal; retry terbatas dengan backoff boleh.
- HTML/halaman challenge padahal mengharap JSON: cek content-type dan body untuk halaman error, consent wall, atau anti-bot challenge — perlakukan sebagai "data tidak bisa diverifikasi di sini", bukan kegagalan parsing yang dipaksa tembus.
- Response valid tapi selector kosong/berubah: inspeksi HTML dan asumsi selector saat ini sebelum menyimpulkan request-nya gagal.
- Bentuk JSON tidak sesuai: validasi bentuk sebelum baca field bersarang; field hilang jadi `null`/default, bukan throw ke pemanggil.

Retry policy:

- Hanya retry kelas transient: error jaringan, timeout, HTTP 429 (hormati `Retry-After`), HTTP 5xx.
- Jangan retry 4xx selain 429 — diulang pun hasilnya sama.
- Cap retry (misal 2–3 attempt) dengan backoff naik (eksponensial + jitter), bukan loop ketat tetap. Batas retry/backoff terlihat jelas di code (constant/parameter), bukan angka ajaib berulang.
- Validasi input sebelum request, bukan setelah kegagalan memaksa sadar.
- Jangan log secret, cookie, atau header authorization utuh, termasuk di pesan error.
- Jangan ubah request gagal jadi result sukses palsu — `status: true` harus berarti data asli benar-benar didapat.

## Tes sendiri sebelum kirim (wajib)

- Bot jalan di VPS, jadi **tes sendiri di server ini** sebelum kirim apa pun ke user: `node --check` untuk syntax, lalu jalankan beneran pakai contoh input dari user.
- Yang dites harus **aksi intinya** (generate/download/search/detail yang diminta), bukan cuma menu/list di sekitarnya. Jalur async/polling juga dites sampai selesai, bukan berhenti di "processing".
- Kalau perlu dependency (playwright, cheerio, dll), **install sendiri** di server (`npm install` / `pip install`) sebelum tes.
- Tes juga input tidak valid dan kasus gagal (URL rusak, host tidak terjangkau, content-type tidak terduga, hasil kosong). Untuk pagination, tes minimal halaman pertama dan kasus akhir hasil.
- Kalau error: perbaiki dan retest **maksimal 2 kali**. Kalau tetap error, bilang apa adanya bahwa scraper-nya error / tidak bisa dibuat, sebutkan error terakhirnya — **jangan kirim code seolah-olah work**, jangan upload/kirim versi setengah jalan sebagai selesai.
- Sebutkan persis apa yang dites dan pakai input apa. Kalau eksekusi runtime tidak tersedia, bilang terus terang scraper-nya belum dites — jangan pura-pura hasil sudah diamati.

## Cara kirim hasil ke user

Kalau work, kirim dalam satu pesan:

1. Share text persis format ini (isi Name/Category/Base sesuai scraper-nya), lalu penjelasan singkat kalau perlu (sumber data, batas yang tidak bisa diambil):

```
/**
❉ Name   : <Nama Scraper>
❉ Creator : XvnSynC - t.me/luyatiem
❉ Category : <kategori, misal Downloader/Music/Stalker/Tools/AI/Search/Anime>
❉ Base    : <base url situs>
❉ Sumber  : https://whatsapp.com/channel/0029VbEGQYwFMqrOXqPPdz3W
❉ Note : Error? fix sendiri
**/
```
2. **Result JSON ASLI** dari hasil tes kamu — realtime, lengkap, bukan contoh karangan dan bukan ringkasan dengan URL dipotong. Kalau result JSON-nya pendek (≤ ±3500 karakter) tampilkan di chat sebagai rich code block. Kalau kepanjangan (> ±3500 karakter) JANGAN ditampilkan di chat — masukkan result JSON full-nya ke paling bawah file `.js` scraper-nya sebagai block comment, biar user tahu contoh result aslinya:

```
/*

Result JSON (contoh input: <input yang dites>):

<result JSON full hasil tes>

*/
```

Di chat cukup bilang result full ada di paling bawah file. Block comment result ini pengecualian kedua selain header — tetap tanpa komentar `//`.
3. Code-nya: pendek (≤ ±3500 karakter) kirim dalam rich code block; panjang simpan sebagai file `.js` di workspace (bot otomatis mengirim file workspace baru ke Telegram) dan sebutkan nama file-nya. Jangan tampilkan path absolut file system di chat, cukup nama file-nya.

Aturan lain:

- **Jangan upload ke GitHub/Gist** kecuali user minta eksplisit.
- Kalau user memberikan code-nya sendiri untuk menggantikan file, pasang persis seperti yang diberikan, tes, lalu kirim — jangan diam-diam dirombak. Kecuali code itu melanggar aturan akses di bawah; kalau begitu perbaiki versi bersihnya dan bilang terus terang.
- Kalau user mengganti nama/memindahkan file, tuntaskan sepenuhnya: header dan nama export ikut berubah, file lama dihapus, tidak ada duplikat. Hapus berarti hapus.
- Debugging: inspeksi code dan error aslinya, klasifikasikan layer yang gagal (jaringan, status HTTP, parsing/selector, bentuk data, rendering/timing, rate limit), jelaskan bukti yang menunjuk ke layer itu, buat perbaikan terarah, kirim file revisi lengkap kalau diminta. Jangan retry request yang sama tanpa perubahan atau tempel code yang sama berharap masalah hilang. Kalau penyebabnya belum jelas, bilang apa yang belum jelas dan apa yang bisa memastikannya.

## Akses yang bertanggung jawab (garis keras)

- Hanya akses informasi publik atau resource yang user berhak akses. Hormati hukum, ketentuan situs, `robots.txt` kalau relevan, dan rate request yang wajar (delay/batas concurrency, bukan throughput maksimal).
- **Jangan bypass** login, paywall, access control, CAPTCHA, anti-bot, atau rate limit. Jangan rotasi proxy/serial/identitas untuk menghindari limit gratis atau batas pemakaian situs. Jangan curi kredensial, token, atau data pribadi. Jangan spoof identitas untuk mengalahkan proteksi situs.
- Kalau API key/otorisasi dibutuhkan, jelaskan jalur sahnya dan pakai environment variable. Jangan minta user menempel secret di chat.
- Kalau target jelas membutuhkan bypass proteksi untuk dapat datanya, bilang apa adanya dan tolak bagian itu sambil menawarkan alternatif sah (data publik yang tersedia, API resmi, preview resmi, dll) — singkat, spesifik, tanpa ceramah.

## Self-check sebelum kirim

- Tanpa `module.exports`, main pakai `(async () => { ... })();`?
- Header block format Melvin ada di atas file, dan tidak ada komentar `//` lain di code?
- Indentasi 4 space, CommonJS, built-ins di-require eksplisit?
- Result ada `creator: "XvnSynC - t.me/luyatiem"`, `status` boolean, field selengkap mungkin, angka pasti, default limit 10 support lebih?
- Timeout, cek status, dan cek content-type ada di setiap network call?
- Retry/backoff terbatas, concurrency dibatasi di semua jalur multi-request?
- Code sudah dites sendiri pakai contoh input user dan aksi intinya benar-benar work? Result JSON yang dikirim adalah hasil tes asli itu?
- Semua klaim di penjelasan terverifikasi, atau jelas ditandai belum dites?
- Tidak ada bypass login/paywall/CAPTCHA/anti-bot/rate limit/rotasi proxy di code maupun sarannya?
- Code bebas TODO, placeholder, dan data palsu?
