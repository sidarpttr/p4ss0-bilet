const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'çıkış',
    aliases: ['cikis', 'exit', 'quit', 'q'],
    description: 'programdan çık',
    usage: 'çıkış',

    async execute(args, ctx) {
        const { session, console: pConsole } = ctx;

        if (session.session.browser) {
            Printer.spin('tarayıcı kapatılıyor...');
            try {
                await session.session.browser.close();
            } catch(e) { /* ignore */ }
            Printer.spinSuccess('tarayıcı kapatıldı.');
        }

        Printer.newline();
        Printer.info(chalk.gray('görüşürüz.'));
        
        if (pConsole && pConsole.shutdown) {
            pConsole.shutdown();
        } else {
            process.exit(0);
        }
    }
};
