const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'seç',
    aliases: ['sec', 'use', 'kullan'],
    description: 'gösterilen maçlardan indeks numarasına göre seçim yapar',
    usage: 'seç <indeks>',

    execute(args, ctx) {
        const { session } = ctx;
        
        if (!session.lastEvents || session.lastEvents.length === 0) {
            Printer.error('önce "göster maçlar" komutuyla maçları listele.');
            return;
        }

        const idxStr = args[0];
        const idx = parseInt(idxStr, 10);

        if (isNaN(idx) || idx < 1 || idx > session.lastEvents.length) {
            Printer.error(`geçersiz indeks. 1 ile ${session.lastEvents.length} arasında bir sayı gir.`);
            return;
        }

        const event = session.lastEvents[idx - 1];
        const id = event.id || event.eventId;
        const name = event.name || 'Bilinmeyen Maç';

        session.set('EVENT_ID', String(id));
        session.set('TEAM', name);

        Printer.newline();
        Printer.successBox(
            `  Maç:      ${chalk.white(name)}\n` +
            `  Event ID: ${chalk.white(id)}`,
            'HEDEF BELİRLENDİ'
        );
        Printer.newline();
    }
};
