#!/usr/bin/env node
const { main } = require('../src/cli');

main(process.argv.slice(2))
    .then(code => {
        if (code === null) return;          // etkileşimli konsol devrede
        process.exitCode = code;
        // stdout'un boşalmasını bekle, sonra kapan (puppeteer handle'ları takılmasın)
        setTimeout(() => process.exit(code), 50).unref();
    })
    .catch(err => {
        console.error(err && err.stack ? err.stack : String(err));
        process.exit(1);
    });
