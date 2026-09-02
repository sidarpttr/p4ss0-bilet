const OPTION_DEFINITIONS = [
    { name: 'TEAM',       required: false, description: 'hedef takım adı',                    default: '' },
    { name: 'EVENT_ID',   required: false, description: 'passo etkinlik id (daha hızlı atış)', default: '' },
    { name: 'TARGET_TIME',required: true,  description: 'satış başlangıç zamanı',             default: '' },
    { name: 'SEAT_COUNT', required: false, description: 'bilet adedi',                        default: 1 },
    { name: 'HEADLESS',   required: false, description: 'tarayıcı gizli mod',                 default: false },
    { name: 'GENRE_ID',   required: false, description: 'passo genre/kategori id',            default: '4615' },
];

const TokenGuard = require('./TokenGuard');

class SessionManager {
    constructor() {
        this.options = {};
        OPTION_DEFINITIONS.forEach(def => {
            this.options[def.name] = def.default;
        });

        this.session = {
            browser:   null,   // PuppeteerClient instance
            api:       null,   // PassoApiClient instance
            userId:    null,
            basketId:  null,
            connected: false,
        };

        this.tokenGuard = new TokenGuard(this);

        this.lastEvents     = null;
        this.lastEventId    = null;
        this.lastCategories = null;
    }

    get(key) {
        return this.options[key.toUpperCase()];
    }

    set(key, value) {
        const upper = key.toUpperCase();
        const def = OPTION_DEFINITIONS.find(d => d.name === upper);
        if (!def) return false;

        if (upper === 'SEAT_COUNT') value = parseInt(value, 10) || 1;
        if (upper === 'HEADLESS')   value = value === 'true' || value === true;

        this.options[upper] = value;
        return true;
    }

    resetOptions() {
        OPTION_DEFINITIONS.forEach(def => {
            this.options[def.name] = def.default;
        });
        this.lastEventId = null;
    }

    getOptionNames()  { return OPTION_DEFINITIONS.map(d => d.name); }
    getDefinitions()  { return OPTION_DEFINITIONS; }

    isReady() {
        const config = require('../config');

        // token bağlan komutuyla config'e yazılmış olmalı
        if (!config.AUTH_TOKEN) return false;
        if (!this.session.connected) return false;

        // required alanlar dolu mu?
        const requiredOk = OPTION_DEFINITIONS
            .filter(d => d.required)
            .every(d => this.options[d.name] !== '' && this.options[d.name] !== undefined);

        // TEAM ya da EVENT_ID'den biri olmalı
        const targetOk = !!(this.options.TEAM || this.options.EVENT_ID);

        return requiredOk && targetOk;
    }

    getMissingRequired() {
        const config = require('../config');
        const missing = [];

        if (!this.session.connected || !config.AUTH_TOKEN) missing.push('BAĞLANTI (bağlan yaz)');

        OPTION_DEFINITIONS
            .filter(d => d.required)
            .filter(d => !this.options[d.name])
            .forEach(d => missing.push(d.name));

        if (!this.options.TEAM && !this.options.EVENT_ID) missing.push('TEAM veya EVENT_ID');

        return missing;
    }
}

module.exports = SessionManager;