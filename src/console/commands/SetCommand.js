const Printer = require('../Printer');
const moment = require('moment');
const inquirer = require('inquirer');
const chalk = require('chalk');

module.exports = {
    name: 'ayarla',
    aliases: ['hedef', 'zaman', 'set'],
    description: 'sihirbaz ile hedef ve zamanı ayarla',
    usage: 'ayarla',

    async execute(args, ctx) {
        const { session } = ctx;

        Printer.newline();
        Printer.divider('cyan');
        Printer.raw(`  ${chalk.cyan.bold('HEDEF VE ZAMAN SIHIRBAZI')}`);
        Printer.divider('cyan');
        Printer.newline();

        try {
            let setMatch = true;
            let setTime = true;

            const hasMatch = !!(session.options.TEAM || session.options.EVENT_ID);
            const hasTime = !!session.options.TARGET_TIME;

            if (hasMatch || hasTime) {
                const whatToSet = await inquirer.prompt([
                    {
                        type: 'list',
                        name: 'action',
                        message: chalk.white('Mevcut ayarlar bulundu. Ne yapmak istersiniz?'),
                        choices: [
                            { name: '1) Maç ve Zamanı Yeniden Ayarla', value: 'both' },
                            { name: '2) Sadece Maçı Değiştir', value: 'match' },
                            { name: '3) Sadece Zamanı Değiştir', value: 'time' },
                            { name: '4) İptal / Çıkış', value: 'cancel' }
                        ]
                    }
                ]);

                if (whatToSet.action === 'cancel') {
                    Printer.warning('ayarlama işlemi iptal edildi.');
                    return;
                }

                setMatch = ['both', 'match'].includes(whatToSet.action);
                setTime = ['both', 'time'].includes(whatToSet.action);
            }

            let newTeam = session.options.TEAM;
            let newEventId = session.options.EVENT_ID;

            if (setMatch) {
                const targetAnswer = await inquirer.prompt([
                    {
                        type: 'list',
                        name: 'targetType',
                        message: chalk.white('Hedef belirleme yöntemi:'),
                        choices: [
                            { name: '1) Takım İsmiyle Arama', value: 'team' },
                            { name: '2) Listeden Maç Seç', value: 'list' },
                            { name: '3) Doğrudan Event ID', value: 'event_id' },
                            { name: '4) İptal / Çıkış', value: 'cancel' }
                        ]
                    }
                ]);

                if (targetAnswer.targetType === 'cancel') {
                    Printer.warning('ayarlama işlemi iptal edildi.');
                    return;
                }

                if (targetAnswer.targetType === 'team') {
                    const ans = await inquirer.prompt([{
                        type: 'input',
                        name: 'teamName',
                        message: chalk.white('Takım adını girin:'),
                        validate: (i) => i.trim().length > 0 || 'Boş olamaz.'
                    }]);
                    newTeam = ans.teamName.trim();
                    newEventId = '';
                } else if (targetAnswer.targetType === 'event_id') {
                    const ans = await inquirer.prompt([{
                        type: 'input',
                        name: 'eventId',
                        message: chalk.white('Event ID girin:'),
                        validate: (i) => i.trim().length > 0 || 'Boş olamaz.'
                    }]);
                    newEventId = ans.eventId.trim();
                    newTeam = '';
                } else if (targetAnswer.targetType === 'list') {
                    if (!session.session.connected) {
                        Printer.error('önce "bağlan" komutuyla bağlanmalısın.');
                        return;
                    }

                    const showCmd = ctx.registry.resolve('göster');
                    if (showCmd) {
                        await showCmd.execute(['maçlar'], ctx);
                    }

                    if (!session.lastEvents || session.lastEvents.length === 0) {
                        Printer.warning('seçilebilir maç bulunamadı.');
                        return;
                    }

                    const ans = await inquirer.prompt([{
                        type: 'input',
                        name: 'idx',
                        message: chalk.white('Hangi maçı istiyorsunuz? (İptal için 0 girin):'),
                        validate: (i) => {
                            const val = parseInt(i, 10);
                            if (isNaN(val)) return 'Lütfen bir sayı girin.';
                            if (val < 0 || val > session.lastEvents.length) return 'Geçersiz indeks numarası.';
                            return true;
                        }
                    }]);

                    const idx = parseInt(ans.idx, 10);
                    if (idx === 0) {
                        Printer.warning('ayarlama işlemi iptal edildi.');
                        return;
                    }

                    const selected = session.lastEvents[idx - 1];
                    newEventId = String(selected.id || selected.eventId);
                    newTeam = selected.name || '';
                }
            }

            let finalMomentStr = session.options.TARGET_TIME;
            let seatCount = session.options.SEAT_COUNT;

            if (setTime) {
                const timeAnswer = await inquirer.prompt([
                    {
                        type: 'list',
                        name: 'dayType',
                        message: chalk.white('Biletler hangi gün satışa çıkıyor?'),
                        choices: [
                            { name: 'Bugün', value: 'today' },
                            { name: 'Yarın', value: 'tomorrow' },
                            { name: 'Başka Bir Tarih', value: 'other' }
                        ]
                    },
                    {
                        type: 'input',
                        name: 'customDate',
                        message: chalk.white('Tarihi girin (DD.MM.YYYY):'),
                        when: (a) => a.dayType === 'other',
                        validate: (i) => moment(i, 'DD.MM.YYYY', true).isValid() || 'Geçersiz format.'
                    },
                    {
                        type: 'input',
                        name: 'time',
                        message: chalk.white('Saat kaçta? (HH:mm):'),
                        validate: (i) => moment(i, 'HH:mm', true).isValid() || 'Geçersiz saat.'
                    },
                    {
                        type: 'input',
                        name: 'seatCount',
                        message: chalk.white('Kaç bilet alınacak?'),
                        default: session.options.SEAT_COUNT || '1',
                        validate: (i) => !isNaN(parseInt(i)) || 'Sayı gir.'
                    }
                ]);

                let finalMoment;
                const tp = timeAnswer.time.split(':');
                if (timeAnswer.dayType === 'today') {
                    finalMoment = moment().hour(+tp[0]).minute(+tp[1]).second(0);
                } else if (timeAnswer.dayType === 'tomorrow') {
                    finalMoment = moment().add(1,'day').hour(+tp[0]).minute(+tp[1]).second(0);
                } else {
                    finalMoment = moment(timeAnswer.customDate,'DD.MM.YYYY').hour(+tp[0]).minute(+tp[1]).second(0);
                }

                finalMomentStr = finalMoment.format('DD.MM.YYYY HH:mm:ss');
                seatCount = timeAnswer.seatCount;
            }

            // Değerleri kaydet
            if (setMatch) {
                session.set('TEAM', newTeam);
                session.set('EVENT_ID', newEventId);
            }
            if (setTime) {
                session.set('TARGET_TIME', finalMomentStr);
                session.set('SEAT_COUNT', seatCount);
            }

            Printer.newline();
            
            const hedefDisplay = session.options.TEAM
                ? `Takım: ${chalk.white.bold(session.options.TEAM)}`
                : (session.options.EVENT_ID ? `Event ID: ${chalk.white.bold(session.options.EVENT_ID)}` : chalk.gray('Belirsiz'));
                
            const zamanDisplay = session.options.TARGET_TIME ? chalk.white.bold(session.options.TARGET_TIME) : chalk.gray('Belirsiz');
            const biletDisplay = session.options.SEAT_COUNT ? chalk.white.bold(session.options.SEAT_COUNT) : '1';

            Printer.successBox(
                `  ${hedefDisplay}\n  Zaman:    ${zamanDisplay}\n  Bilet:    ${biletDisplay} adet`,
                'AYARLAR KAYDEDILDI'
            );
            Printer.newline();
            
        } catch (err) {
            if (err.isTtyError) {
                Printer.error('sihirbaz çalıştırılamadı.');
            } else {
                Printer.warning('sihirbaz iptal edildi.');
            }
        }
    }
};
