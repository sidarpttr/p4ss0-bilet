const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'yardım',
    aliases: ['yardim', 'help', '?'],
    description: 'komut listesini gösterir',
    usage: 'yardım [komut]',

    execute(args, ctx) {
        const { registry } = ctx;

        if (args.length > 0) {
            const cmd = registry.resolve(args[0]);
            if (!cmd) {
                Printer.error(`bilinmeyen komut: ${args[0]}`);
                return;
            }
            Printer.newline();
            const aliasStr = cmd.aliases && cmd.aliases.length > 0 ? chalk.gray(` (${cmd.aliases.join(', ')})`) : '';

            Printer.box(
                `  ${chalk.white.bold('Komut:')}       ${chalk.cyan(cmd.name)}${aliasStr}\n` +
                `  ${chalk.white.bold('Açıklama:')}    ${cmd.description}\n` +
                `  ${chalk.white.bold('Kullanım:')}    ${chalk.yellow(cmd.usage)}`,
                { borderColor: 'cyan', title: chalk.white.bold('KOMUT DETAYI') }
            );
            Printer.newline();
            return;
        }

        const commands = registry.getAll();
        
        const coreCommands = commands.filter(c => ['yardım', 'ayarla', 'sıfırla', 'seç', 'göster', 'banner', 'temizle', 'çıkış'].includes(c.name));
        const actionCommands = commands.filter(c => ['bağlan', 'başlat', 'durum', 'tarayıcı', 'yenile'].includes(c.name));

        Printer.table(
            '   Temel Komutlar',
            ['Komut', 'Açıklama'],
            coreCommands.map(c => {
                const aliasStr = c.aliases && c.aliases.length > 0 ? chalk.gray(` (${c.aliases.join(', ')})`) : '';
                return [c.name + aliasStr, c.description];
            })
        );

        Printer.table(
            '   Aksiyon Komutları',
            ['Komut', 'Açıklama'],
            actionCommands.map(c => {
                const aliasStr = c.aliases && c.aliases.length > 0 ? chalk.gray(` (${c.aliases.join(', ')})`) : '';
                return [c.name + aliasStr, c.description];
            })
        );
    }
};
