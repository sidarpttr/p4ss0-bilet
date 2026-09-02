/**
 * Tüm istemci hataları tek tip. `code` hem CLI çıkış kodunu hem de
 * makine okunur JSON çıktısını belirler.
 */
const EXIT_CODES = {
    OK:               0,
    GENERIC:          1,
    USAGE:            2,
    AUTH_REQUIRED:    3,
    TARGET_NOT_FOUND: 4,
    NO_STOCK:         5,
    ABORTED:          6,
    TIMEOUT:          7,
    BROWSER:          8,
    API:              9,
};

class PassoError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.name = 'PassoError';
        this.code = code in EXIT_CODES ? code : 'GENERIC';
        this.details = details;
    }

    get exitCode() {
        return EXIT_CODES[this.code] ?? EXIT_CODES.GENERIC;
    }

    toJSON() {
        return { code: this.code, message: this.message, ...this.details };
    }
}

module.exports = { PassoError, EXIT_CODES };
