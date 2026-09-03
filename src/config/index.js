module.exports = {
    BASE_URL: 'https://ticketingweb.passo.com.tr',
    AUTH_TOKEN: '',

    // Koltuk haritasi akisinda addseattobasket gövdesinde gidiyor. Gerçek bir
    // satın almadan yakalandı (web kanalı). Etkinliğe göre değişirse
    // PASSO_CHANNEL_GROUP ile ezilebilir.
    CHANNEL_GROUP_ID: Number(process.env.PASSO_CHANNEL_GROUP) || 58657,
};
