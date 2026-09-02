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

module.exports = PassoApiClient;
