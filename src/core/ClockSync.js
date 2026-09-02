const TimeUtils = require('../utils/TimeUtils');

/**
 * Yerel saat ile sunucu saati arasındaki farkı ölçer.
 *
 * Sniper mantığı tamamen yerel saate dayanıyor; makinenin saati 3 saniye
 * ileriyse satış açılmadan atıp 400 yiyorsun, geriyse treni kaçırıyorsun.
 * HTTP `Date` başlığı saniye çözünürlüklü, o yüzden birden çok örnek alıp
 * en düşük gidiş-dönüş süreli olanların medyanını kullanıyoruz (~±500ms).
 */
class ClockSync {
    /**
     * @param {Object} httpClient  PuppeteerClient
     * @param {string} url         ölçüm için istek atılacak adres
     * @param {Object} [opts]      { samples }
     * @returns {Promise<{offsetMs:number, samples:number, rttMs:number}|null>}
     */
    static async measure(httpClient, url, opts = {}) {
        const sampleCount = opts.samples || 3;
        const results = [];

        for (let i = 0; i < sampleCount; i++) {
            const sentAt = Date.now();
            let res;
            try {
                res = await httpClient.fetch(url, 'HEAD');
            } catch (e) {
                continue;
            }
            const receivedAt = Date.now();
            if (!res || !res.date) continue;

            const serverMs = Date.parse(res.date);
            if (Number.isNaN(serverMs)) continue;

            const rtt = receivedAt - sentAt;
            // Date başlığı saniyeye yuvarlı → saniyenin ortasını varsay.
            const localMid = sentAt + rtt / 2;
            results.push({ offset: (serverMs + 500) - localMid, rtt });

            if (i < sampleCount - 1) await TimeUtils.delay(120);
        }

        if (results.length === 0) return null;

        results.sort((a, b) => a.rtt - b.rtt);
        const best = results.slice(0, Math.max(1, Math.ceil(results.length / 2)));
        const offsets = best.map(r => r.offset).sort((a, b) => a - b);
        const median = offsets[Math.floor(offsets.length / 2)];

        return {
            offsetMs: Math.round(median),
            samples: results.length,
            rttMs: Math.round(best[0].rtt),
        };
    }
}

module.exports = ClockSync;
