/**
 * Kroki verisinden satılabilir koltuk seçimi.
 *
 * Passo'nun `getallseats` yanıtı tüm stadyumu tek çağrıda veriyor
 * (value.blockList[].seatViewList[]) ve satılabilir koltuklar, dolu olanlardan
 * FAZLADAN alanlar taşıyor:
 *
 *   dolu: {isSold:true,  refSeatClassId:117,   refSeatCategoryId:0}
 *   boş : {isSold:false, refSeatClassId:14635, refSeatCategoryId:14370432,
 *          refChannelGroupId:42658, rgb:"#6f00ff"}
 *
 * Yani "boş" demek için isSold yetmiyor — koltuğun bir SATIŞ KATEGORİSİ de
 * olmalı. Kategorisi olmayan koltuk (kombine, protokol, misafir) bize kapalı.
 *
 * Buradaki fonksiyonlar ağ bilmez; girdi ham yanıt, çıktı düz koltuk listesi.
 */

/**
 * blockList[].seatViewList[] yapısını düz listeye çevirir.
 * Blok id'sini EBEVEYNDEN taşır: koltuğun kendi blockId'si güvenilir olsa da
 * bazı yanıtlarda 0 geliyor.
 */
function flattenBlocks(data) {
    const bloklar = data?.value?.blockList;
    if (!Array.isArray(bloklar)) return [];

    const out = [];
    for (const b of bloklar) {
        const blockId = b.id || b.blockId;
        const blockName = b.blockName || b.name || '';
        for (const s of (b.seatViewList || [])) {
            out.push({ ...s, blockId: s.blockId || blockId, blockName });
        }
    }
    return out;
}

/**
 * Gerçekten satın alınabilir koltuklar.
 * @param {Array} seats flattenBlocks çıktısı
 */
function sellableSeats(seats) {
    return seats.filter(s =>
        s.isSold === false &&
        !s.isReserved &&
        !!s.refSeatCategoryId &&      // satış kategorisi yoksa bize kapalı
        !!s.id &&
        !!s.blockId
    );
}

/**
 * addseattobasket gövdesi için koltuğu parametreye çevirir.
 * Alan adı eşlemesi buradan geçsin — Passo'nun adlandırması tutarsız
 * (refSeatClassId / refSeatClassID gibi).
 */
function toBasketParams(seat, { eventId, seatCategoryVariantId }) {
    return {
        seatId: seat.id,
        seatClassId: seat.refSeatClassId ?? seat.refSeatClassID,
        blockId: seat.blockId,
        seatCategoryId: seat.refSeatCategoryId,
        // Kanal grubu ETKİNLİĞE GÖRE değişiyor (Kocaelispor 58657, derbi 42658).
        // Sabit değer göndermek sessizce yanlış olurdu.
        channelGroupId: seat.refChannelGroupId,
        seatCategoryVariantId,
        eventId,
    };
}

/**
 * İstenen adette koltuk seçer; mümkünse aynı blok ve aynı sırada yan yana.
 *
 * @param {Array} seats  sellableSeats çıktısı
 * @param {number} count kaç koltuk
 * @returns {Array} seçilen koltuklar (count'tan az olabilir)
 */
function pickSeats(seats, count = 1) {
    if (count <= 1) return seats.slice(0, Math.max(0, count));

    // Blok + sıra bazında grupla, sıra numarasına göre dizip ardışık pencere ara.
    const gruplar = new Map();
    for (const s of seats) {
        const anahtar = `${s.blockId}|${s.rowName ?? s.rowNo ?? ''}`;
        if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
        gruplar.get(anahtar).push(s);
    }

    for (const grup of gruplar.values()) {
        if (grup.length < count) continue;
        grup.sort((a, b) => (a.seatId ?? a.id) - (b.seatId ?? b.id));

        // Ardışık koltuk numarası penceresi
        for (let i = 0; i + count <= grup.length; i++) {
            const pencere = grup.slice(i, i + count);
            const ardisik = pencere.every((s, k) =>
                k === 0 || (s.seatId ?? s.id) - (pencere[k - 1].seatId ?? pencere[k - 1].id) === 1);
            if (ardisik) return pencere;
        }
    }

    // Yan yana bulunamadı: aynı bloktan olsun yeter.
    for (const grup of gruplar.values()) {
        if (grup.length >= count) return grup.slice(0, count);
    }

    // O da yoksa nereden bulursak.
    return seats.slice(0, count);
}

module.exports = { flattenBlocks, sellableSeats, toBasketParams, pickSeats };
