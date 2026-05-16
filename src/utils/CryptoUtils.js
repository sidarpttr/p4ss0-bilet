const crypto = require('crypto');
const moment = require('moment');

class CryptoUtils {
    /**
     * Generates CVR and UTC strings required for validation of critical Passo API endpoints
     */
    static generateCvrAndUtc(endpointName, token) {
        const utc = moment.utc();
        const utcValue = utc.format('DD.MM.YYYY-HH:mm:ss');
        
        const r0 = utc.format('DD');   
        const r1 = utc.format('MM');   
        const r2 = utc.format('YYYY'); 
        const r3 = utc.format('HH');   
        const r4 = utc.format('mm');   
        const r5 = utc.format('ss');   

        const tokenLast32 = token.length >= 32 ? token.slice(-32) : token.padStart(32, 'x').slice(-32);
        const endpointNameClean = endpointName.split('?')[0].split('/').pop().toLowerCase();

        const checkStr = r3 + r5 + r1 + endpointNameClean + r0 + r2 + r4 + tokenLast32;
        const c = crypto.createHash('md5').update(checkStr).digest('hex').toLowerCase();

        const signStr = r0 + r1 + r2 + c + r3 + r4 + r5;
        const cvr = crypto.createHash('sha1').update(signStr).digest('hex').toLowerCase();

        return { cvr, utcValue };
    }
}

module.exports = CryptoUtils;
