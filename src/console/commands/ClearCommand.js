const Printer = require("../Printer");

module.exports = {
    name: 'temizle',
    aliases: ['clear', 'cls'],
    description: 'ekranı temizle',
    usage: 'temizle',

    execute(args, ctx) {
        console.clear();
        Printer.banner(ctx.bannerManager);
    }
};
