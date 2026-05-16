const moment = require('moment');

class TimeUtils {
    static delay(ms) {
        return new Promise(res => setTimeout(res, ms));
    }

    static parseDate(dateStr) {
        return moment(dateStr, 'DD.MM.YYYY HH:mm:ss');
    }

    static now() {
        return moment();
    }
}

module.exports = TimeUtils;
