const config = require('../config');
const CryptoUtils = require('../utils/CryptoUtils');

class PassoApiClient {
    /**
     * @param {Object} httpClient  fetch(url, method, body, headers) sunan istemci (PuppeteerClient)
     * @param {Object} [options]   { baseUrl, genreId }
     */
    constructor(httpClient, options = {}) {
        this.httpClient = httpClient;
        this.baseUrl = options.baseUrl || config.BASE_URL;
        this.genreId = options.genreId || '4615';
    }

    _getHeaders(endpointName) {
        const headers = {
            'Authorization': `Bearer ${config.AUTH_TOKEN}`
        };

        if (endpointName.toLowerCase() === 'addbestseatstobasket') {
            const { cvr, utcValue } = CryptoUtils.generateCvrAndUtc(endpointName, config.AUTH_TOKEN);
            headers['cvr'] = cvr;
            headers['utc'] = utcValue;
        }
        return headers;
    }

    async getUserInfo() {
        const url = `${this.baseUrl}/api/passoweb/GetUserInfo`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('GetUserInfo'));
    }

    /**
     * @param {Object} [opts] { genreId, from, size }
     */
    async getAllEvents(opts = {}) {
        const url = `${this.baseUrl}/api/passoweb/allevents`;
        const body = {
            GenreId: String(opts.genreId || this.genreId),
            from: opts.from || 0,
            size: opts.size || 50,
        };
        return this.httpClient.fetch(url, 'POST', body, this._getHeaders('allevents'));
    }

    async getCategories(eventId) {
        const url = `${this.baseUrl}/api/passoweb/getcategories?eventId=${eventId}&serieId=&tickettype=100&campaignId=null&validationintegrationid=null`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getcategories'));
    }

    async getVariants(eventId, seatCategoryId) {
        const url = `${this.baseUrl}/api/passoweb/getvariants?eventId=${eventId}&serieId=&campaignid=null&validationintegrationid=null&seatcategoryid=${seatCategoryId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getvariants'));
    }

    async getBlocks(eventId, seatCategoryId) {
        const url = `${this.baseUrl}/api/passoweb/getavailableblocklist?eventId=${eventId}&serieId=&seatCategoryId=${seatCategoryId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getavailableblocklist'));
    }

    /** Etkinligin mekan sablonu — getAllSeats bunun id'sini istiyor. */
    async getVenueTemplate(eventId) {
        const url = `${this.baseUrl}/api/passoweb/getvenuetemplate?eventId=${eventId}&serieId=`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getvenuetemplate'));
    }

    /**
     * TUM stadyumun koltuklari (kroki-oncelikli etkinliklerde SPA bunu cagiriyor).
     * Yanit cok megabayt olabilir.
     */
    async getAllSeats(eventId, venueTemplateId) {
        const url = `${this.baseUrl}/api/passoweb/getallseats` +
            `?eventId=${eventId}&serieId=&venueTemplateId=${venueTemplateId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getallseats'));
    }

    /**
     * Verilen bloklar icin toplu koltuk durumu.
     * Yalnizca id/isSold/isReserved anlamli — diger alanlar 0 doner.
     */
    async getAllSeatStatus(eventId, blockIds) {
        const list = Array.isArray(blockIds) ? blockIds.join(',') : String(blockIds);
        const url = `${this.baseUrl}/api/passoweb/getallseatstatus` +
            `?eventId=${eventId}&serieId=&blockIdList=${list}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getallseatstatus'));
    }

    /**
     * Bir bloktaki koltuklari doner.
     *
     * Passo'nun IKI satis akisi var: bazi etkinlikler "en iyi koltugu sen sec"
     * (addbestseatstobasket), bazilari koltuk haritasindan tek tek secim
     * istiyor. Derbi ikincisiydi ve bot sadece birinci dili biliyordu.
     *
     * Yanit: value[] — { id, isSold, isReserved, refSeatClassID, rowName, displayName }
     * DIKKAT: yanitin icindeki blockId/seatCategoryId alanlari 0 geliyor,
     * sorgu parametrelerindeki degerler kullanilmali.
     */
    async getSeats(eventId, seatCategoryId, blockId) {
        const url = `${this.baseUrl}/api/passoweb/getseats` +
            `?eventId=${eventId}&serieId=&seatCategoryId=${seatCategoryId}&blockId=${blockId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getseats'));
    }

    /**
     * Belirli bir koltugu sepete atar (koltuk haritasi akisi).
     *
     * @param {Object} p
     * @param {number} p.seatId                 getseats yanitindaki `id`
     * @param {number} p.seatClassId            getseats yanitindaki `refSeatClassID`
     * @param {number} p.blockId
     * @param {number} p.seatCategoryId
     * @param {number} p.seatCategoryVariantId
     * @param {number} p.eventId
     * @param {number} [p.channelGroupId]
     * @param {boolean} [p.signed] cvr/utc imzasi eklensin mi
     */
    async addSeatToBasket(p) {
        const url = `${this.baseUrl}/api/passoweb/addseattobasket`;
        const body = {
            seatId: p.seatId,
            seatClassId: p.seatClassId,
            blockId: p.blockId,
            seatCategoryVariantId: p.seatCategoryVariantId,
            seatCategoryTicketTypeId: p.seatCategoryTicketTypeId || 100,
            seatCategoryId: p.seatCategoryId,
            channelGroupId: p.channelGroupId ?? config.CHANNEL_GROUP_ID,
            DiscountIntegrationId: null,
            eventId: p.eventId,
        };

        // Gercek istegin imzali olup olmadigini gozlemleyemedik (defter header
        // tutmuyor). Imzasiz deniyoruz; cagiran taraf reddedilirse imzali
        // tekrar deneyecek.
        const headers = p.signed
            ? this._getHeaders('addbestseatstobasket')   // cvr/utc uretir
            : this._getHeaders('addseattobasket');

        if (p.signed) {
            const { cvr, utcValue } = CryptoUtils.generateCvrAndUtc('addseattobasket', config.AUTH_TOKEN);
            headers.cvr = cvr;
            headers.utc = utcValue;
        }

        return this.httpClient.fetch(url, 'POST', body, headers);
    }

    /**
     * @param {number} [seats] istenen bilet adedi (varsayılan 1)
     */
    async addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId, seats = 1) {
        const count = Math.max(1, parseInt(seats, 10) || 1);
        const url = `${this.baseUrl}/api/passoweb/addbestseatstobasket`;
        const body = {
            blockId: blockId,
            seatCategoryTicketTypeId: 100,
            seatCategoryId: seatCategoryId,
            sidebyside: true,
            discountIntegrationId: null,
            variantCount: [{ seatCategoryVariantId: variantId, count }],
            eventId: eventId
        };
        return this.httpClient.fetch(url, 'POST', body, this._getHeaders('addbestseatstobasket'));
    }
}

/**
 * Passo yanitini basarili sayabilir miyiz?
 *
 * Passo hatalari HTTP 200 ile de donebiliyor ve zarf su sekilde:
 *   {"isError":true,"message":"...","userFriendlyMsg":"...","resultCode":20394}
 *
 * Eski kontrol `!data.error` bakiyordu — o alan HIC yok, dolayisiyla her yanit
 * "basarili" sayiliyordu. Sepete eklenmemis bilet icin kutlama basmak, en
 * pahali yalan turu: kullanici bileti aldigini sanip satisi kaciriyor.
 */
function isSuccess(res) {
    if (!res || res.status !== 200) return false;

    const d = res.data;
    if (!d || typeof d !== 'object') return false;   // HTML/duz metin = govde hatasi

    if (d.isError === true || d.error === true) return false;
    if (typeof d.resultCode === 'number' && d.resultCode !== 0 && d.resultCode !== 200) return false;

    return true;
}

/** Kullaniciya gosterilecek hata mesajini cikarir. */
function errorMessage(res) {
    const d = res?.data;
    if (!d) return `HTTP ${res?.status ?? '?'}`;
    if (typeof d === 'string') return d.slice(0, 300);
    return d.userFriendlyMsg || d.message || `HTTP ${res.status}` +
        (d.resultCode ? ` (kod ${d.resultCode})` : '');
}

module.exports = PassoApiClient;
module.exports.isSuccess = isSuccess;
module.exports.errorMessage = errorMessage;
