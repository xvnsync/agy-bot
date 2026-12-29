# 🤖 AGYVEL — Antigravity Telegram Bot

Bot Telegram penghubung ke **Google Antigravity CLI (`agy`)** dengan arsitektur multi-tenant (tiap user punya workspace dan sesi terisolasi), auto-failover kuota multi-akun, dan panel owner.

* **Creator:** Vellzyy
* **Channel WhatsApp:** [https://whatsapp.com/channel/0029VbDl6c1KmCPJErq9ox3F](https://whatsapp.com/channel/0029VbDl6c1KmCPJErq9ox3F)

---

## ⚡ Fitur Utama

* **Multi-Tenant & Isolated**: Tiap pengguna Telegram punya folder data, sesi chat, token, dan workspace sendiri.
* **Headless Google OAuth**: Login Google Antigravity langsung lewat tombol link di Telegram (`/login`).
* **Multi-Account & Auto-Failover**: Simpan banyak akun Google. Jika akun utama limit kuota, bot otomatis switch ke akun cadangan.
* **Rich Telegram Menu**: Menu utama memakai Rich Messages Telegram dengan tabel command, tabel status sesi, dan tombol interaktif.
* **Streaming Response**: Jawaban AI mengalir dinamis dengan indikator proses dan tool yang sedang berjalan.
* **Panel Owner & Broadcast**: Toggle mode Public/Private bot secara instan dan broadcast pesan ke seluruh user.
* **Pterodactyl Egg Ready**: Auto-download dan extract binary `agy` via pure Node.js tanpa butuh `curl` atau akses root/sudo.

---

## 🧩 Telegram Framework

Project menggunakan [`@icanseeuanywhere/telekaf`](https://www.npmjs.com/package/@icanseeuanywhere/telekaf), fork kompatibel Telegraf dengan dukungan Rich Messages Telegram. Menu rich memakai tabel dan tombol interaktif; handler command dan middleware tetap menggunakan pola Telegraf agar perubahan kompatibel dengan struktur lama.

## 🚀 Cara Menjalankan

### 1. Di Panel Pterodactyl (Egg Node.js)
Kalo lu run di panel Pterodactyl egg Node.js, langkahnya sangat simpel:
1. Upload semua file project ke root server panel.
2. Salin/rename `.env.example` menjadi `.env`, lalu isi minimal:
   ```env
   TELEGRAM_BOT_TOKEN=token_bot_kamu
   OWNER_ID=id_telegram_owner
   PUBLIC=yes
   ```
3. Pastikan Startup Command diatur ke:
   ```bash
   npm start
   ```
4. Tekan tombol **Start** pada panel. Bot otomatis mengecek dependensi dan mengunduh `agy` binary sendiri saat pertama kali dijalankan!

---

### 2. Di VPS / Server Linux
Kalo lu run di VPS biasa:
1. Clone repositori dan masuk ke foldernya:
   ```bash
   git clone https://github.com/apasisokabytm-glitch/agy-telegram-bot.git
   cd agy-telegram-bot
   ```
2. Buat file `.env` dari contoh template:
   ```bash
   cp .env.example .env
   nano .env
   ```
3. Install dependensi dan jalankan:
   ```bash
   npm install
   npm start
   ```
   Atau jalankan di background menggunakan **PM2**:
   ```bash
   pm2 start ecosystem.config.js
   pm2 logs agy-telegram-bot
   ```

---

## ⚙️ Pengaturan Lingkungan (`.env`)

```env
# Token bot dari @BotFather
TELEGRAM_BOT_TOKEN=8606454248:xxx

# Nama bot yang tampil di banner menu & status
BOT_NAME=AI VELZYY

# Watermark di bagian bawah setiap chat balasan AI (kosongkan jika tidak ingin pakai)
WATERMARK=✨ AI VELZYY

# Mode akses bot: yes (publik), no (khusus owner)
PUBLIC=yes

# Telegram numeric user ID pemilik bot (wajib)
OWNER_ID=123456789

# ID tambahan untuk target broadcast (opsional, pisahkan dengan koma)
ALLOWED_USERS=

# Model default AI
MODEL=gemini-3.8-flash-medium
MODE=auto
EFFORT=medium
```

---

## 📋 Daftar Perintah Telegram

| Perintah | Keterangan |
|---|---|
| `/start` / `/menu` | Menampilkan menu utama dan informasi bot |
| `/login` | Login Google OAuth Antigravity via Telegram |
| `/addaccount` | Menambahkan akun Google cadangan |
| `/listaccount` | Daftar akun terhubung & status kuota |
| `/switchaccount` | Beralih akun aktif secara manual |
| `/quota` | Cek sisa kuota Antigravity |
| `/status` | Cek status sistem, workspace, dan model |
| `/owner` | Panel khusus owner (toggle Public/Private & broadcast) |
| `/broadcast <pesan>` | Kirim pesan siaran ke semua pengguna |
| `/models` | Lihat model global yang sedang aktif |
| `/model <nama>` | Owner: ganti model Antigravity global |
| `/provider` | Owner: kelola provider API eksternal |
| `/persona` | Atur karakter gaya bicara AI |
| `/cancel` | Batalkan proses atau sesi login yang berjalan |
| `/files` | Melihat file di workspace |
| `/get <nama>` | Unduh file dari workspace ke chat |
| `/new` | Reset riwayat percakapan / sesi baru |

## Rich Telegram UI

The bot uses `@icanseeuanywhere/telekaf` to send Telegram Rich Messages for
structured replies and edited responses. Rich formatting is applied to command
results, account and workspace information, AI answers, operation summaries,
and error reports. Short-lived progress indicators remain regular messages so
they can be updated reliably; their final result is edited into a Rich Message.

If the Telegram client or Bot API rejects a Rich Message, the bot falls back to
a regular Telegram message where possible.

## Code formatting

The project uses four spaces for indentation. `.editorconfig` and
`.prettierrc.json` define a 100-character print width to keep expressions and
function calls from stretching across the editor. Preserve these settings when
editing the source.


## Global AI Provider Manager

Owner dapat mendaftarkan gateway API yang kompatibel dengan OpenAI Chat Completions. Konfigurasi provider dan model aktif bersifat global, sehingga semua pengguna menggunakan model yang dipilih owner. Pengguna biasa tidak dapat menambah provider atau mengganti model.

Atur `OWNER_ID` di `.env` menggunakan Telegram numeric user ID pemilik bot. `PUBLIC=yes` mengizinkan semua pengguna memakai bot; `PUBLIC=no` membatasi akses hanya untuk owner.

Perintah owner:

- `/provider add` — tambah provider melalui wizard Base URL, API Key, dan Model ID.
- `/provider list` — daftar provider tersimpan.
- `/provider use <provider-id> <model-id>` — aktifkan model gateway secara global.
- `/provider refresh <provider-id>` — ambil ulang daftar model dari endpoint `/models`.
- `/provider test` — uji endpoint daftar model provider aktif.
- `/provider native <model-id>` atau `/model <model-id>` — kembali ke model AGY native.
- `/provider remove <provider-id>` — hapus provider.

Gateway eksternal harus menyediakan endpoint `GET /models` dan `POST /chat/completions` dengan autentikasi Bearer. Base URL contoh: `https://example.com/v1`. API key dienkripsi menggunakan AES-256-GCM dan kunci lokal pada `data/.provider-secret`; jangan menghapus file tersebut atau memindahkan `providers.json` tanpa menyalin file kunci itu.

**Batasan custom gateway:** integrasi ini menjalankan percakapan teks melalui Chat Completions. Fitur agent AGY seperti eksekusi terminal, tool calls, MCP, dan pengeditan workspace tetap tersedia pada mode Google Antigravity native; fitur tersebut belum otomatis tersedia pada custom gateway.
