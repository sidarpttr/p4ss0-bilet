const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'sıfırla',
    aliases: ['sifirla', 'reset', 'clearopts'],
    description: 'mevcut ayarları sıfırlar (takım, saat, bilet sayısı vb.)',
    usage: 'sıfırla',

    execute(args, ctx) {
        const { session } = ctx;
        
        session.resetOptions();
        
        Printer.newline();
        Printer.successBox('  Tüm ayarlar başarıyla sıfırlandı.', 'AYARLAR SIFIRLANDI');
        Printer.newline();
    }
};
