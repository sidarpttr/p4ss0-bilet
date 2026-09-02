const moment = require('moment');

class JwtUtils {
    /**
     * JWT payload'ını çözer. JWT değilse veya bozuksa null döner.
     */
    static decodePayload(token) {
        if (!token || typeof token !== 'string') return null;

        const parts = token.split('.');
        if (parts.length < 2) return null;

        try {
            const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            const json = Buffer.from(b64, 'base64').toString('utf8');
            return JSON.parse(json);
        } catch (e) {
            return null;
        }
    }

    /**
     * Token'ın son kullanma anı (moment) veya null.
     */
    static expiresAt(token) {
        const payload = JwtUtils.decodePayload(token);
        if (!payload || !payload.exp) return null;
        return moment.unix(payload.exp);
    }

    /**
     * Token'ın ölmesine kaç saniye kaldı. Bilinmiyorsa null.
     */
    static secondsLeft(token) {
        const exp = JwtUtils.expiresAt(token);
        if (!exp) return null;
        return exp.diff(moment(), 'seconds');
    }
}

module.exports = JwtUtils;
