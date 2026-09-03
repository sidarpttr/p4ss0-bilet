const moment = require('moment');

const INPUT_FORMATS = [
    'DD.MM.YYYY HH:mm:ss',
    'DD.MM.YYYY HH:mm',
    'YYYY-MM-DD HH:mm:ss',
    'YYYY-MM-DD HH:mm',
    'YYYY-MM-DDTHH:mm:ss',
    'DD.MM HH:mm:ss',
    'DD.MM HH:mm',
    'HH:mm:ss',
    'HH:mm',
];

const TIME_ONLY = ['HH:mm:ss', 'HH:mm'];

class TimeUtils {
    static delay(ms) {
        return new Promise(res => setTimeout(res, ms));
    }

    /**
     * İptal edilebilir bekleme. signal tetiklenirse erken döner.
     */
    static async sleep(ms, signal) {
        if (!signal) return TimeUtils.delay(ms);
        if (signal.aborted) return;
        await new Promise(res => {
            const t = setTimeout(done, ms);
            function done() { clearTimeout(t); signal.removeEventListener('abort', done); res(); }
            signal.addEventListener('abort', done, { once: true });
        });
    }

    static parseDate(dateStr) {
        return moment(dateStr, 'DD.MM.YYYY HH:mm:ss');
    }

    /**
     * Bir oturum bitiş damgasını moment'e çevirir.
     *
     * Passo'nun access tokeni JWT DEĞİL — ömrü tokenin içinde taşınmıyor,
     * localStorage'da storage_expire_token_date olarak ayrı duruyor. Formatını
     * garanti edemediğimiz için (epoch / ISO / gg.aa.yyyy) hepsini deniyoruz.
     *
     * @returns {Object|null} moment ya da çözülemezse null
     */
    static parseExpiry(raw) {
        if (raw === null || raw === undefined || raw === '') return null;

        const s = String(raw).trim().replace(/^"|"$/g, '');
        if (!s) return null;

        if (/^\d{10}$/.test(s)) return moment.unix(Number(s));      // epoch saniye
        if (/^\d{13}$/.test(s)) return moment(Number(s));           // epoch milisaniye

        const iso = moment(s, moment.ISO_8601, true);
        if (iso.isValid()) return iso;

        const m = moment(s, [
            'DD.MM.YYYY HH:mm:ss', 'DD.MM.YYYY HH:mm',
            'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DDTHH:mm:ss.SSS',
            'MM/DD/YYYY HH:mm:ss', 'DD/MM/YYYY HH:mm:ss',
        ], true);
        return m.isValid() ? m : null;
    }

    static now() {
        return moment();
    }

    /**
     * Esnek hedef zaman çözümleyici.
     *   "17.05.2026 12:00:00" | "17.05.2026 12:00" | "2026-05-17 12:00" | "12:00"
     * Sadece saat verilmişse bugüne uygulanır; o an geçmişte kalıyorsa yarına kayar.
     *
     * @returns {{moment: moment.Moment, assumedTomorrow: boolean}|null}
     */
    static resolveTarget(input, now = moment()) {
        if (!input) return null;
        const raw = String(input).trim();

        for (const fmt of INPUT_FORMATS) {
            const m = moment(raw, fmt, true);
            if (!m.isValid()) continue;

            let assumedTomorrow = false;

            if (TIME_ONLY.includes(fmt)) {
                m.year(now.year()).month(now.month()).date(now.date());
                if (m.isSameOrBefore(now)) { m.add(1, 'day'); assumedTomorrow = true; }
            } else if (fmt.startsWith('DD.MM ')) {
                m.year(now.year());
                if (m.isBefore(now.clone().subtract(1, 'day'))) m.add(1, 'year');
            }

            if (fmt.endsWith('HH:mm')) m.second(0);
            m.millisecond(0);
            return { moment: m, assumedTomorrow };
        }
        return null;
    }

    /**
     * "90s" | "5m" | "2h" | "1500ms" | "120" (sn) → milisaniye. Geçersizse null.
     */
    static parseDuration(input) {
        if (input === undefined || input === null || input === '') return null;
        const raw = String(input).trim().toLowerCase();
        const m = raw.match(/^(\d+(?:[.,]\d+)?)\s*(ms|s|sn|m|dk|h|sa)?$/);
        if (!m) return null;
        const value = parseFloat(m[1].replace(',', '.'));
        switch (m[2]) {
            case 'ms': return Math.round(value);
            case 'm': case 'dk': return Math.round(value * 60_000);
            case 'h': case 'sa': return Math.round(value * 3_600_000);
            default: return Math.round(value * 1000);
        }
    }

    /**
     * 3725000 → "1sa 2dk 5sn"
     */
    static humanize(ms) {
        if (ms === null || ms === undefined) return '—';
        const total = Math.max(0, Math.round(ms / 1000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const parts = [];
        if (h) parts.push(`${h}sa`);
        if (m) parts.push(`${m}dk`);
        if (s || parts.length === 0) parts.push(`${s}sn`);
        return parts.join(' ');
    }

    /**
     * Türkçe karakterleri katlayan arama normalizasyonu.
     * "Beşiktaş" ve "besiktas" eşleşsin diye.
     */
    static fold(text) {
        return String(text || '')
            .replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i')
            .replace(/Ş/g, 's').replace(/ş/g, 's')
            .replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
            .replace(/Ü/g, 'u').replace(/ü/g, 'u')
            .replace(/Ö/g, 'o').replace(/ö/g, 'o')
            .replace(/Ç/g, 'c').replace(/ç/g, 'c')
            .toLowerCase()
            .trim();
    }
}

module.exports = TimeUtils;
