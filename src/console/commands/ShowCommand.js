const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'göster',
    aliases: ['goster', 'show'],
    description: 'bilgi gösterir (ayarlar, maçlar, kategoriler)',
    usage: 'göster <ayarlar|maçlar|kategoriler>',

    async execute(args, ctx) {
        const { session } = ctx;
        const subcommand = (args[0] || '').toLowerCase();

        switch (subcommand) {
            case 'ayarlar':
            case 'options':
            case 'opts':
                return _showOptions(session);
            
            case 'maçlar':
            case 'maclar':
            case 'events':
                return await _showEvents(session);
            
            case 'kategoriler':
            case 'categories':
            case 'cats':
                return await _showCategories(session);

            default:
                Printer.error(`kullanım: ${chalk.cyan('göster')} ${chalk.gray('<ayarlar|maçlar|kategoriler>')}`);
                break;
        }
    }
};

function _showOptions(session) {
    Printer.optionsTable(session.options, session.getDefinitions());
}

async function _showEvents(session) {
    if (!session.session.connected) {
        Printer.error(`önce ${chalk.cyan('"bağlan"')} komutuyla bağlan.`);
        return;
    }

    Printer.spin('maçlar çekiliyor...');
    try {
        const res = await session.session.api.getAllEvents();
        const list = res.data?.valueList || res.data?.data?.valueList;

        if (!Array.isArray(list) || list.length === 0) {
            Printer.spinFail('maç bulunamadı.');
            return;
        }

        session.lastEvents = list;
        Printer.spinSuccess(`${list.length} maç çekildi.`);

        const rows = list.map((e, i) => {
            const id = e.id || e.eventId;
            const name = e.name || 'N/A';
            const date = e.eventDate || e.date || '';
            return [String(i + 1), String(id), name, date];
        });

        Printer.table('Aktif Maçlar', ['#', 'Event ID', 'Maç', 'Tarih'], rows);
    } catch (err) {
        Printer.spinFail('maçlar çekilemedi: ' + err.message);
    }
}

async function _showCategories(session) {
    if (!session.session.connected) {
        Printer.error(`önce ${chalk.cyan('"bağlan"')} komutuyla bağlan.`);
        return;
    }

    if (!session.lastEventId) {
        if (session.options.TEAM && session.lastEvents) {
            const match = session.lastEvents.find(e => 
                e.name && e.name.toLowerCase().includes(session.options.TEAM.toLowerCase())
            );
            if (match) {
                session.lastEventId = match.id || match.eventId;
            }
        }

        if (!session.lastEventId) {
            Printer.error(`önce ${chalk.cyan('"göster maçlar"')} ile maçları listele veya TEAM ayarla.`);
            return;
        }
    }

    Printer.spin(`event ${session.lastEventId} için kategoriler çekiliyor...`);
    try {
        const res = await session.session.api.getCategories(session.lastEventId);
        const cats = res.data?.valueList || res.data?.data?.valueList;

        if (!Array.isArray(cats) || cats.length === 0) {
            Printer.spinFail('kategori bulunamadı.');
            return;
        }

        session.lastCategories = cats;
        Printer.spinSuccess(`${cats.length} kategori çekildi.`);

        const rows = cats.map((c, i) => {
            const id = c.id || c.seatCategoryId;
            const name = c.name || c.categoryName || 'N/A';
            const price = c.price ? `₺${c.price}` : 'N/A';
            const available = c.availableCount !== undefined ? String(c.availableCount) : '?';
            return [String(i + 1), String(id), name, price, available];
        });

        Printer.table('Kategoriler', ['#', 'ID', 'Kategori', 'Fiyat', 'Müsait'], rows);
    } catch (err) {
        Printer.spinFail('kategoriler çekilemedi: ' + err.message);
    }
}
