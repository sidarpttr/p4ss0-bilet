const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');

const DEFAULT_FILE = path.join(ROOT, 'data', 'settings.json');

/**
 * Uygulamanın tüm ayarları tek yerde. Öncelik sırası:
 *   CLI bayrağı  >  ortam değişkeni  >  ayar dosyası  >  varsayılan
 */
const DEFAULTS = {
    baseUrl:        'https://ticketingweb.passo.com.tr',
    siteUrl:        'https://www.passo.com.tr',
    genreId:        '4615',

    // hedef
    eventId:        '',
    team:           '',
    targetTime:     '',
    seats:          1,

    // tarayıcı
    chromePath:     '',
    profileDir:     path.join(ROOT, 'data', 'chrome_profile'),
    headless:       false,

    // zamanlama (saniye)
    warmupSec:      60,
    heartbeatSec:   120,
    deadlineSec:    120,
    loginTimeoutSec: 300,

    // saat kalibrasyonu
    clockSync:      true,
    clockSyncMinMs: 1200,
};

const TYPES = {
    seats: 'int', warmupSec: 'int', heartbeatSec: 'int', deadlineSec: 'int',
    loginTimeoutSec: 'int', clockSyncMinMs: 'int',
    headless: 'bool', clockSync: 'bool',
};

// PASSO_* ortam değişkeni → ayar adı
const ENV_MAP = {
    PASSO_BASE_URL:   'baseUrl',
    PASSO_SITE_URL:   'siteUrl',
    PASSO_GENRE_ID:   'genreId',
    PASSO_EVENT_ID:   'eventId',
    PASSO_TEAM:       'team',
    PASSO_SEATS:      'seats',
    PASSO_CHROME:     'chromePath',
    PASSO_PROFILE:    'profileDir',
    PASSO_HEADLESS:   'headless',
    PASSO_WARMUP:     'warmupSec',
    PASSO_HEARTBEAT:  'heartbeatSec',
    PASSO_DEADLINE:   'deadlineSec',
};

function coerce(key, value) {
    const type = TYPES[key];
    if (value === undefined || value === null) return value;
    if (type === 'int') {
        const n = parseInt(value, 10);
        return Number.isNaN(n) ? DEFAULTS[key] : n;
    }
    if (type === 'bool') {
        if (typeof value === 'boolean') return value;
        return ['1', 'true', 'evet', 'yes', 'on'].includes(String(value).toLowerCase());
    }
    return value;
}

class Settings {
    constructor(values, file) {
        this.file = file;
        this.values = values;
    }

    /**
     * @param {string} [file]      ayar dosyası (vars: data/settings.json, PASSO_CONFIG ile değişir)
     * @param {Object} [overrides] CLI bayrakları — en yüksek öncelik
     */
    static load(file, overrides = {}) {
        const target = file || process.env.PASSO_CONFIG || DEFAULT_FILE;
        const values = { ...DEFAULTS };
        let fromFile = {};

        try {
            if (fs.existsSync(target)) {
                fromFile = JSON.parse(fs.readFileSync(target, 'utf-8'));
            }
        } catch (e) {
            fromFile = { __error: e.message };
        }

        const fileError = fromFile.__error;
        delete fromFile.__error;

        for (const [key, val] of Object.entries(fromFile)) {
            if (key in DEFAULTS) values[key] = coerce(key, val);
        }

        for (const [env, key] of Object.entries(ENV_MAP)) {
            if (process.env[env] !== undefined && process.env[env] !== '') {
                values[key] = coerce(key, process.env[env]);
            }
        }

        for (const [key, val] of Object.entries(overrides)) {
            if (val === undefined) continue;
            if (key in DEFAULTS) values[key] = coerce(key, val);
        }

        const s = new Settings(values, target);
        s.fileError = fileError || null;
        s.fileExists = fs.existsSync(target);
        return s;
    }

    get(key)      { return this.values[key]; }
    all()         { return { ...this.values }; }
    static keys() { return Object.keys(DEFAULTS); }
    static defaults() { return { ...DEFAULTS }; }
    static isKey(k)   { return k in DEFAULTS; }

    set(key, value) {
        if (!Settings.isKey(key)) return false;
        this.values[key] = coerce(key, value);
        return true;
    }

    /**
     * Sadece varsayılandan farklı olan alanları diske yazar.
     */
    save(patch = {}) {
        for (const [k, v] of Object.entries(patch)) this.set(k, v);

        const out = {};
        for (const key of Settings.keys()) {
            if (JSON.stringify(this.values[key]) !== JSON.stringify(DEFAULTS[key])) {
                out[key] = this.values[key];
            }
        }

        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file, JSON.stringify(out, null, 2) + '\n', 'utf-8');
        this.fileExists = true;
        return this.file;
    }
}

module.exports = Settings;
module.exports.DEFAULTS = DEFAULTS;
