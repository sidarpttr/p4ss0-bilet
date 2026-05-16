const TimeUtils = require('../utils/TimeUtils');

class TicketBot {
    constructor(api, cli, browser) {
        this.api = api;
        this.cli = cli;
        this.browser = browser;
        
        this.userId = null;
        this.basketId = null;
    }

    async run(teamName, targetMoment) {
        let success = false;
        try {
            this.cli.log(`\nHedef Zaman: ${targetMoment.format('DD.MM.YYYY HH:mm:ss')}`);
            this.cli.log(`Satışa 1 dakika kalana kadar bekleme moduna geçildi...`);

            await this._waitForWarmup(targetMoment);

            this.cli.log(`\n[${TimeUtils.now().format('HH:mm:ss')}] Warm-Up Fazı başlıyor!`);
            await this._initBrowserAndSession();

            this.cli.log(`\nHassas Geri Sayım: Satış saatine 5 saniye kalana kadar bekleniyor...`);
            await this._waitForPrecisionCountdown(targetMoment);
            
            this.cli.log("\n5 SANİYE KALDI! Sistem tetikte bekliyor...");
            await this._waitForTargetTime(targetMoment);

            this.cli.log(`\n[${TimeUtils.now().format('HH:mm:ss.SSS')}] SATIŞ BAŞLADI! İSTEKLER FIRLATILIYOR!`);
            
            const eventId = await this._findEventLoop(teamName);
            const categories = await this._fetchCategoriesLoop(eventId);
            
            const { blockId, seatCategoryId, variantId } = await this._findAvailableBlock(eventId, categories);

            success = await this._addToBasket(eventId, blockId, seatCategoryId, variantId);

        } catch (err) {
            this.cli.error('\nBir Hata Oluştu: ' + (err.message || err.toString()));
        } finally {
            if (!success) {
                this.cli.log('Hata veya başarısızlık durumu, tarayıcı kapatılıyor...');
                await this.browser.close();
            } else {
                this.cli.log('Bilet sepette! İşlemi tarayıcı üzerinden tamamlayabilirsiniz.');
            }
        }
    }

    async _waitForWarmup(targetMoment) {
        const warmupTime = targetMoment.clone().subtract(1, 'minutes');
        while (TimeUtils.now().isBefore(warmupTime)) {
            await TimeUtils.delay(1000);
        }
    }

    async _waitForPrecisionCountdown(targetMoment) {
        const triggerTime = targetMoment.clone().subtract(5, 'seconds');
        while (TimeUtils.now().isBefore(triggerTime)) {
            await TimeUtils.delay(50);
        }
    }

    async _waitForTargetTime(targetMoment) {
        while (TimeUtils.now().isBefore(targetMoment)) {
            await TimeUtils.delay(10);
        }
    }

    async _initBrowserAndSession() {
        this.cli.log(`Tarayıcı başlatılıyor...`);
        await this.browser.init();
        
        this.cli.log("Passo'nun ana sayfasına gidiliyor...");
        await this.browser.goto('https://www.passo.com.tr');

        try {
            this.cli.log("Kullanıcı bilgileri çekiliyor (GetUserInfo)...");
            const res = await this.api.getUserInfo();
            const userInfoData = res.data?.value || res.data;
            
            this.userId = userInfoData?.userId || 12345;
            this.basketId = userInfoData?.basketId || 67890;
            this.cli.log(`Geçerli Kullanıcı: userId=${this.userId}, basketId=${this.basketId}\n`);
        } catch (err) {
            this.cli.error("GetUserInfo hatası, mock ile devam edilecek: " + err.message);
            this.userId = 12345;
            this.basketId = 67890;
        }
    }

    async _findEventLoop(teamName) {
        while (true) {
            const res = await this.api.getAllEvents();
            const list = res.data?.valueList || res.data?.data?.valueList;
            
            if (Array.isArray(list)) {
                const match = list.find(e => e.name && e.name.toLowerCase().includes(teamName.toLowerCase()));
                if (match) {
                    const eventId = match.id || match.eventId;
                    this.cli.log(`[${TimeUtils.now().format('HH:mm:ss.SSS')}] Maç Bulundu: ${match.name} (Event ID: ${eventId})`);
                    return eventId;
                }
            }
            // Hızlı döngü
            await TimeUtils.delay(100);
        }
    }

    async _fetchCategoriesLoop(eventId) {
        while (true) {
            const res = await this.api.getCategories(eventId);
            const categories = res.data?.valueList || res.data?.data?.valueList;
            
            if (Array.isArray(categories) && categories.length > 0) {
                this.cli.log(`[${TimeUtils.now().format('HH:mm:ss.SSS')}] Kategoriler başarıyla çekildi!`);
                return categories.sort((a, b) => (a.price || 0) - (b.price || 0));
            }
            await TimeUtils.delay(100);
        }
    }

    async _findAvailableBlock(eventId, categories) {
        for (const cat of categories) {
            const catId = cat.id || cat.seatCategoryId;
            let variantId = cat.variantId || cat.seatCategoryVariantId;

            if (!variantId) {
                try {
                    const res = await this.api.getVariants(eventId, catId);
                    let vList = res.data?.value?.variants || res.data?.valueList || res.data?.value || res.data;
                    if (Array.isArray(vList) && vList.length > 0) {
                        variantId = vList[0].id || vList[0].seatCategoryVariantId;
                    }
                } catch(e) { /* ignore */ }
            }

            if (!variantId) continue;

            await TimeUtils.delay(100);
            const blocksRes = await this.api.getBlocks(eventId, catId);
            const blocks = blocksRes.data?.valueList || blocksRes.data?.items || blocksRes.data?.data?.valueList;
            
            if (Array.isArray(blocks) && blocks.length > 0) {
                const blockId = blocks[0].id || blocks[0].blockId;
                this.cli.log(`Başarı: Kategori ${catId} üzerinden Blok ${blockId} bulundu!`);
                return { blockId, seatCategoryId: catId, variantId };
            }
        }
        throw new Error("Uygun blok hiçbir kategoride bulunamadı.");
    }

    async _addToBasket(eventId, blockId, seatCategoryId, variantId) {
        await TimeUtils.delay(100);
        this.cli.log('Sepete ekleniyor...');
        
        const res = await this.api.addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId);

        if (res.status === 200 && (!res.data?.error)) {
            this.cli.log('\n======================================================');
            this.cli.log('  BAŞARILI! BİLET SEPETE EKLENDİ! TARAYICIYI KAPATMAYIN!  ');
            this.cli.log('======================================================\n');
            this.cli.log('\x07'); // Bell sound
            return true;
        } else {
            this.cli.log(`\nHata: Sepete eklenemedi.\n${JSON.stringify(res.data, null, 2)}`);
            return false;
        }
    }
}

module.exports = TicketBot;
