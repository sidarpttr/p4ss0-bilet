const puppeteer = require('puppeteer');
const moment = require('moment');
const crypto = require('crypto');
const readline = require('readline');

// Kimlik Doğrulama: Gerçek token buraya girilecek (en az 32 karakter)
const AUTH_TOKEN = "DHZHUMUdA8HUDTlgRWfY+jQbYbdvt1StQuNQIgnR+ry1+esGZwctyicziRxYjqX/UzABmh5WCDTjXnKDy1Aa+7XnWMyVn8gTz5YeteZ+dUxkgvWTTrVs+ayjwsnUUosCAhmxqPpBqafhm1M//DCWTfGK16TtNOZFeXKCJnp+JHcm7+oJfCGeFw==";
let userId = null;
let basketId = null;

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const BASE_URL = 'https://ticketingweb.passo.com.tr';

function generateCvrAndUtc(endpointName, token) {
    const utc = moment.utc(); // Tek bir zaman nesnesi al
    const utcValue = utc.format('DD.MM.YYYY-HH:mm:ss'); // Formatı sabitle (LOWERCASE YAPMA)

    const r0 = utc.format('DD');   
    const r1 = utc.format('MM');   
    const r2 = utc.format('YYYY'); 
    const r3 = utc.format('HH');   
    const r4 = utc.format('mm');   
    const r5 = utc.format('ss');   

    const tokenLast32 = token.length >= 32 ? token.slice(-32) : token.padStart(32, 'x').slice(-32);
    
    // Endpoint adını path'ten çekerken temizle (Sorgu parametrelerini at)
    const endpointNameClean = endpointName.split('?')[0].split('/').pop().toLowerCase();

    // MD5 Hesabı
    const checkStr = r3 + r5 + r1 + endpointNameClean + r0 + r2 + r4 + tokenLast32;
    const c = crypto.createHash('md5').update(checkStr).digest('hex').toLowerCase();

    // SHA1 Hesabı
    const signStr = r0 + r1 + r2 + c + r3 + r4 + r5;
    const cvr = crypto.createHash('sha1').update(signStr).digest('hex').toLowerCase();

    // generateCvrAndUtc içinde return öncesine ekle:
    console.log(`--- DEBUG CVR ---`);
    console.log(`Endpoint: ${endpointNameClean}`);
    console.log(`Zaman Damgası (UTC): ${utcValue}`);
    console.log(`MD5'e Giren String: ${checkStr}`);
    console.log(`Oluşturulan CVR: ${cvr}`);
    console.log(`-----------------`);

    return { cvr, utcValue }; // utcValue olduğu gibi dönsün
}

/**
 * Puppeteer (Tarayıcı) İçinden Fetch İsteği Atan Fonksiyon
 * Bu sayede istekler tarayıcı ortamından çıkmış gibi görünür, CF cookies & SSL fingerprint bypass edilir.
 */
async function fetchViaPuppeteer(page, path, method = 'GET', body = null) {
    const url = `${BASE_URL}${path}`;
    const endpointName = path.split('?')[0].split('/').pop();
    
    // Yalnızca addbestseatstobasket için CVR üret (Diğer apilerde CVR yollamak CORS patlatıyor)
    let cvr = null;
    let utcValue = null;
    if (endpointName.toLowerCase() === 'addbestseatstobasket') {
        const generated = generateCvrAndUtc(endpointName, AUTH_TOKEN);
        cvr = generated.cvr;
        utcValue = generated.utcValue;
    }

    const stringifiedBody = body ? JSON.stringify(body) : undefined;
    
    const response = await page.evaluate(async (fetchUrl, fetchMethod, fetchBody, cvrHeader, utcHeader, token) => {
        try {
            const fetchOptions = {
                method: fetchMethod,
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json, text/plain, */*',
                    'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7'
                }
            };
            
            if (cvrHeader) fetchOptions.headers['cvr'] = cvrHeader;
            if (utcHeader) fetchOptions.headers['utc'] = utcHeader;

            if (fetchMethod !== 'GET' && fetchMethod !== 'HEAD') {
                fetchOptions.headers['Content-Type'] = 'application/json';
                fetchOptions.body = fetchBody;
            }

            const res = await fetch(fetchUrl, fetchOptions);
            
            // Eğer JSON dönerse parse et, aksi takdirde string al.
            const responseText = await res.text();
            let data = null;
            try { data = JSON.parse(responseText); } catch(e) { data = responseText; }
            
            return { status: res.status, data: data, ok: res.ok };
        } catch (e) {
            return { status: 500, error: e.toString() };
        }
    }, url, method, stringifiedBody, cvr, utcValue, AUTH_TOKEN);

    if (response.error) {
        throw new Error(`Puppeteer Fetch Hatası: ${response.error}`);
    }

    return response;
}

const delay = ms => new Promise(res => setTimeout(res, ms));

async function askQuestion(query) {
    return new Promise(resolve => rl.question(query, resolve));
}

async function main() {
    try {
        const teamName = await askQuestion('Hangi takımın maçını istiyorsun? ');
        const targetTimeStr = await askQuestion('Biletin satışa çıkacağı Günü, Saati, Dakikayı ve Saniyeyi gir (Örn: 17.04.2026 10:00:00): ');
        
        const targetMoment = moment(targetTimeStr, 'DD.MM.YYYY HH:mm:ss');
        if (!targetMoment.isValid()) {
            console.error('Geçersiz tarih formatı!');
            rl.close();
            return;
        }

        console.log(`\nHedef Zaman: ${targetMoment.format('DD.MM.YYYY HH:mm:ss')}`);
        console.log(`Satışa 1 dakika kalana kadar bekleme moduna geçildi...`);

        const warmupTime = targetMoment.clone().subtract(1, 'minutes');
        while (moment().isBefore(warmupTime)) {
            await delay(1000);
        }

        console.log(`\n[${moment().format('HH:mm:ss')}] Warm-Up (Hazırlık) Fazı başlıyor!`);
        let browser;
        let success = false;
        try {
            console.log(`Tarayıcı başlatılıyor (Cloudflare'ı geçmek için headless: false)...`);
            
            browser = await puppeteer.launch({ 
                headless: false,  
                args: ['--no-sandbox', '--disable-setuid-sandbox'] 
            });
            
            const page = await browser.newPage();
            await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36');
            
            console.log("Passo'nun ana sayfasına gidiliyor (CF çerezleri toplanıyor)...");
            await page.goto('https://www.passo.com.tr', { waitUntil: 'networkidle2', timeout: 60000 });

            try {
                console.log("Kullanıcı bilgileri çekiliyor (GetUserInfo)...");
                const res = await fetchViaPuppeteer(page, '/api/passoweb/GetUserInfo', 'GET');
                
                let userInfoData = res.data?.value || res.data;
                userId = userInfoData?.userId;
                basketId = userInfoData?.basketId;

                if (!userId || !basketId) {
                    console.error(`Hata: GetUserInfo'dan userId veya basketId okunamadı. Yanıt: ${JSON.stringify(res.data)}`);
                    console.log("Mock kullanılarak devam edilecek...\n");
                    userId = 12345;
                    basketId = 67890;
                } else {
                    console.log(`Geçerli Kullanıcı: userId=${userId}, basketId=${basketId}\n`);
                }
            } catch (err) {
                console.error("GetUserInfo isteği sırasında hata:", err.message);
                userId = 12345;
                basketId = 67890;
            }

            console.log(`\nHassas Geri Sayım: Satış saatine 5 saniye kalana kadar bekleniyor...`);
            const triggerTime = targetMoment.clone().subtract(5, 'seconds');
            while (moment().isBefore(triggerTime)) {
                await delay(50);
            }
            
            console.log("\n5 SANIYE KALDI! Sistem tetikte bekliyor...");
            while (moment().isBefore(targetMoment)) {
                await delay(10); // Milisaniye düzeyinde hassas bekleme
            }

            console.log(`\n[${moment().format('HH:mm:ss.SSS')}] SATIŞ BAŞLADI! İSTEKLER FIRLATILIYOR!`);
            
            let eventId = null;
            let categories = [];
            
            // Kategori ve Blok Arama Döngüsü: 100ms delay ile devam et
            while (true) {
                if (!eventId) {
                    const eventsRes = await fetchViaPuppeteer(page, '/api/passoweb/allevents', 'POST', {
                        GenreId: "4615",
                        from: 0,
                        size: 50
                    });

                    const eventsList = eventsRes.data?.valueList || eventsRes.data?.data?.valueList;
                    if (Array.isArray(eventsList)) {
                        const match = eventsList.find(e => e.name && e.name.toLowerCase().includes(teamName.toLowerCase()));
                        if (match) {
                            eventId = match.id || match.eventId;
                            console.log(`[${moment().format('HH:mm:ss.SSS')}] Maç Bulundu: ${match.name} (Event ID: ${eventId})`);
                        }
                    }
                }

                if (eventId) {
                    const catsRes = await fetchViaPuppeteer(page, `/api/passoweb/getcategories?eventId=${eventId}&serieId=&tickettype=100&campaignId=null&validationintegrationid=null`, 'GET');
                    categories = catsRes.data?.valueList || catsRes.data?.data?.valueList;
                    
                    if (Array.isArray(categories) && categories.length > 0) {
                        console.log(`[${moment().format('HH:mm:ss.SSS')}] Kategoriler başarıyla çekildi!`);
                        break;
                    }
                }

                await delay(100); // Satış anında çok hızlı tekrar (100ms)
            }
            
            // Fiyata göre küçükten büyüğe sırala (En uygun biletler önce)
            categories.sort((a, b) => {
                const priceA = a.price || 0;
                const priceB = b.price || 0;
                return priceA - priceB;
            });

            let blockId = null;
            let seatCategoryId = null;
            let seatCategoryVariantId = null;

            for (const category of categories) {
                seatCategoryId = category.id || category.seatCategoryId;
                seatCategoryVariantId = category.variantId || category.seatCategoryVariantId;

                if (!seatCategoryVariantId) {
                    try {
                        const varsRes = await fetchViaPuppeteer(page, `/api/passoweb/getvariants?eventId=${eventId}&serieId=&campaignid=null&validationintegrationid=null&seatcategoryid=${seatCategoryId}`, 'GET');
                        
                        let vList = varsRes.data?.value?.variants || varsRes.data?.valueList;
                        if (!vList && Array.isArray(varsRes.data?.value)) vList = varsRes.data.value;
                        if (!vList && Array.isArray(varsRes.data)) vList = varsRes.data;

                        if (Array.isArray(vList) && vList.length > 0) {
                            seatCategoryVariantId = vList[0].id || vList[0].seatCategoryVariantId;
                        }
                    } catch(e) { /* ignore */ }
                }

                if (!seatCategoryVariantId) {
                    continue;
                }

                // Blokları çekmek için artık 1000ms değil 100ms
                await delay(100);
                const blocksRes = await fetchViaPuppeteer(page, `/api/passoweb/getavailableblocklist?eventId=${eventId}&serieId=&seatCategoryId=${seatCategoryId}`, 'GET');
                const blocks = blocksRes.data?.valueList || blocksRes.data?.items || blocksRes.data?.data?.valueList;
                
                if (Array.isArray(blocks) && blocks.length > 0) {
                    blockId = blocks[0].id || blocks[0].blockId;
                    console.log(`Başarı: Kategori ${seatCategoryId} üzerinden Blok ${blockId} bulundu!`);
                    break;
                }
            }

            if (!blockId) {
                throw new Error("Uygun blok hiçbir kategoride bulunamadı (biletler tükenmiş olabilir).");
            }

            // Sepete Ekle
            await delay(100);
            console.log('Sepete ekleniyor...');
            const addRes = await fetchViaPuppeteer(page, '/api/passoweb/addbestseatstobasket', 'POST', {
                blockId: blockId,
                seatCategoryTicketTypeId: 100,
                seatCategoryId: seatCategoryId,
                sidebyside: true,
                discountIntegrationId: null,
                variantCount: [
                    {
                        seatCategoryVariantId: seatCategoryVariantId,
                        count: 1
                    }
                ],
                eventId: eventId
            });

            if (addRes.status === 200 && (!addRes.data?.error)) {
                console.log('\n\n======================================================');
                console.log('🎉 BAAŞARILI! BİLET SEPETE EKLENDİ! TARAYICIYI KAPATMAYIN! 🎉');
                console.log('======================================================\n');
                console.log('\x07'); // Sesli uyarı karakteri (bell)
                success = true;
            } else {
                console.log('\nError: Sepete eklenemedi.\n', JSON.stringify(addRes.data, null, 2));
            }

        } catch (err) {
            console.error('\nBir Hata Oluştu:', err.message || err);
        } finally {
            rl.close();
            if (!success) {
                console.log('Hata veya başarısızlık durumu, tarayıcı kapatılıyor...');
                if (browser) await browser.close();
            } else {
                console.log('Bilet sepette! İşlemi tarayıcı üzerinden tamamlayabilirsiniz.');
                // success=true durumunda browser kapatılmaz!
            }
        }
    } catch (e) {
        console.error("Genel Hata:", e);
        rl.close();
    }
}

main();
