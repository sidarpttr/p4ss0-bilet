const config = require('../config');
const CryptoUtils = require('../utils/CryptoUtils');

class PassoApiClient {
    constructor(httpClient) {
        this.httpClient = httpClient;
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
        const url = `${config.BASE_URL}/api/passoweb/GetUserInfo`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('GetUserInfo'));
    }

    async getAllEvents() {
        // We use a POST request with GenreId as previously needed
        const url = `${config.BASE_URL}/api/passoweb/allevents`;
        const body = { GenreId: "4615", from: 0, size: 50 };
        return this.httpClient.fetch(url, 'POST', body, this._getHeaders('allevents'));
    }

    async getCategories(eventId) {
        const url = `${config.BASE_URL}/api/passoweb/getcategories?eventId=${eventId}&serieId=&tickettype=100&campaignId=null&validationintegrationid=null`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getcategories'));
    }

    async getVariants(eventId, seatCategoryId) {
        const url = `${config.BASE_URL}/api/passoweb/getvariants?eventId=${eventId}&serieId=&campaignid=null&validationintegrationid=null&seatcategoryid=${seatCategoryId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getvariants'));
    }

    async getBlocks(eventId, seatCategoryId) {
        const url = `${config.BASE_URL}/api/passoweb/getavailableblocklist?eventId=${eventId}&serieId=&seatCategoryId=${seatCategoryId}`;
        return this.httpClient.fetch(url, 'GET', null, this._getHeaders('getavailableblocklist'));
    }

    async addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId) {
        const url = `${config.BASE_URL}/api/passoweb/addbestseatstobasket`;
        const body = {
            blockId: blockId,
            seatCategoryTicketTypeId: 100,
            seatCategoryId: seatCategoryId,
            sidebyside: true,
            discountIntegrationId: null,
            variantCount: [{ seatCategoryVariantId: variantId, count: 1 }],
            eventId: eventId
        };
        return this.httpClient.fetch(url, 'POST', body, this._getHeaders('addbestseatstobasket'));
    }
}

module.exports = PassoApiClient;
