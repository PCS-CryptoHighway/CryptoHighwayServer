/**
 * PANEL SAYFASI — tek dosya HTML (21.304).
 *
 * Desen `site.shell.ts` ile aynı: şablon motoru YOK, template literal →
 * `res.send`. Yeni bir ön yüz altyapısı (React/build adımı) açmak MONEY IN'den
 * uzaklaşmak olurdu; panel bir formdur, uygulama değil.
 *
 * ⚠ Sayfa SIRSIZDIR: `ADMIN_API_SECRET` buraya GÖMÜLMEZ. Reader anahtarı
 * tarayıcıya girer, `sessionStorage`da durur, her istekte `X-Admin-Secret`
 * başlığıyla gider. Sekme kapanınca silinir.
 *
 * Önizleme, oyuncunun GÖRECEĞİ biçimi taklit eder — iOS'un ölçülmüş
 * davranışıyla birebir: yüzde `Double` olarak ham basılır ("%22.0"),
 * `USDT` → "CASH", diğer semboller "Spot BTC", makro hükmü eşikleri
 * (>=0.5 · >0 · ==0 · >-0.5 · diğer). Amaç: "eksiksiz" gözle doğrulanabilsin.
 */
import { NAKIT_SEMBOLU } from './sinyal-nakit';

export const panelHtml = (): string => `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Sinyal Paneli — CryptoHighway</title>
<style>
  :root {
    --zemin: #0b0d10; --kap: #14181d; --kap2: #1b2027; --cizgi: #262d36;
    --metin: #e7ecf2; --sonuk: #8d99a8; --vurgu: #37e0a0; --uyari: #ffb020; --hata: #ff5c5c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--zemin); color: var(--metin);
         font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { padding: 16px 24px; border-bottom: 1px solid var(--cizgi); display: flex;
           gap: 16px; align-items: center; flex-wrap: wrap; position: sticky; top: 0;
           background: var(--zemin); z-index: 5; }
  h1 { font-size: 16px; margin: 0; letter-spacing: .08em; text-transform: uppercase; }
  .duzen { display: grid; grid-template-columns: minmax(0,1fr) 380px; gap: 24px; padding: 24px; align-items: start; }
  @media (max-width: 1100px) { .duzen { grid-template-columns: 1fr; } }
  section { background: var(--kap); border: 1px solid var(--cizgi); border-radius: 12px;
            padding: 16px; margin-bottom: 16px; }
  section > h2 { font-size: 12px; letter-spacing: .1em; text-transform: uppercase;
                 color: var(--sonuk); margin: 0 0 12px; }
  label { display: block; margin: 10px 0 4px; font-size: 12px; color: var(--sonuk); }
  input, select, textarea { width: 100%; padding: 8px 10px; border-radius: 8px;
    border: 1px solid var(--cizgi); background: var(--kap2); color: var(--metin); font: inherit; }
  textarea { min-height: 70px; resize: vertical; }
  .satir { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .rozet { display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 999px;
           border: 1px solid var(--cizgi); color: var(--sonuk); margin-left: 6px; vertical-align: middle; }
  .r-ekran { color: var(--vurgu); border-color: var(--vurgu); }
  .r-kural { color: var(--uyari); border-color: var(--uyari); }
  .r-zorunlu { color: var(--hata); border-color: var(--hata); }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 11px; color: var(--sonuk); font-weight: 500; padding: 4px; }
  td { padding: 4px; }
  button { padding: 9px 14px; border-radius: 8px; border: 1px solid var(--cizgi);
           background: var(--kap2); color: var(--metin); font: inherit; cursor: pointer; }
  button:hover { border-color: var(--sonuk); }
  button.ana { background: var(--vurgu); color: #05231a; border-color: var(--vurgu); font-weight: 600; }
  button.ikincil { background: transparent; }
  button.tehlike { border-color: var(--uyari); color: var(--uyari); }
  .ipucu { font-size: 11px; color: var(--sonuk); margin-top: 4px; }
  .uyari { color: var(--uyari); }
  .hata { color: var(--hata); }
  .tamam { color: var(--vurgu); }
  #durum { padding: 10px 24px; border-bottom: 1px solid var(--cizgi); font-size: 12px; }
  .onizleme { position: sticky; top: 76px; }
  .kart { background: var(--kap2); border: 1px solid var(--cizgi); border-radius: 12px;
          padding: 14px; margin-bottom: 12px; }
  .kart .baslik { font-size: 11px; color: var(--sonuk); letter-spacing: .08em; text-transform: uppercase; }
  .varlik { display: flex; justify-content: space-between; padding: 3px 0; font-size: 13px; }
  .kuralSatir { display: grid; grid-template-columns: 1.2fr 1fr 1.2fr 1fr auto; gap: 6px; margin-bottom: 6px; }
  .mini { font-size: 11px; color: var(--sonuk); }
</style>
</head>
<body>
<header>
  <h1>Sinyal Paneli</h1>
  <input id="gizliAnahtar" type="password" placeholder="Yönetim anahtarı" style="max-width:260px" />
  <button id="baglan" class="ikincil">Bağlan ve yayındaki sinyali getir</button>
  <span id="baglantiDurumu" class="mini"></span>
</header>
<div id="durum" class="mini">Anahtarı gir ve bağlan. Panel yalnız bu tarayıcıda tutar, sayfaya gömülmez.</div>

<div class="duzen">
  <div>
    <section>
      <h2>Yayındaki sinyal</h2>
      <div id="yayinOzeti" class="mini">Henüz okunmadı.</div>
    </section>

    <section>
      <h2>True Position kartı</h2>
      <label>Yön <span class="rozet r-kural">ekranda yazmaz · alım sinyalinde zorunlu</span></label>
      <select id="truePositionLabel">
        <option value="">— yön yok (yalnız "Hepsini sat" günü) —</option>
        <option value="LONG">LONG</option>
        <option value="SHORT">SHORT</option>
      </select>
      <label>Açıklama — İngilizce <span class="rozet r-ekran">kartta görünür</span></label>
      <textarea id="description" placeholder="Kartın tek açıklama satırı"></textarea>
      <label>Açıklama — Türkçe <span class="rozet r-ekran">TR oyuncuda görünür</span></label>
      <textarea id="trDescription" placeholder="Boş bırakılırsa TR oyuncu İngilizce metni görür"></textarea>
      <label style="display:flex;align-items:center;gap:8px;margin-top:12px">
        <input type="checkbox" id="executeAllowed" checked style="width:auto" />
        Execute açık <span class="rozet r-ekran">kapatılırsa kilit görünür</span>
      </label>
      <div class="ipucu uyari">Kilit sessizdir: oyuncuya sebep yazılmaz, yalnız kilit ikonu görünür.</div>
    </section>

    <section>
      <h2>Piyasa satırı</h2>
      <div class="satir">
        <div>
          <label>Piyasa <span class="rozet r-ekran">grafik kartının 1. satırı</span></label>
          <input id="currentMarket" list="piyasaSecenek" placeholder="BULLISH" />
          <datalist id="piyasaSecenek"><option>BULLISH</option><option>BEARISH</option><option>NEUTRAL</option></datalist>
        </div>
        <div>
          <label>Trend <span class="rozet r-ekran">2. satır · bildirime de girer</span></label>
          <input id="marketTrend" list="trendSecenek" placeholder="UPTREND" />
          <datalist id="trendSecenek"><option>UPTREND</option><option>DOWNTREND</option><option>SIDEWAYS</option></datalist>
        </div>
      </div>
      <label>Trend değeri (−1.00 … +1.00) <span class="rozet r-ekran">çubuk çizer · sayı yazılmaz</span></label>
      <input id="trendValue" type="number" step="0.01" min="-1" max="1" placeholder="-0.22" />
      <div class="ipucu">0 yazarsan çubuk hiç çizilmez; ekranda "veri yok" ile aynı görünür.</div>
    </section>

    <section>
      <h2>Olasılıklar kartı</h2>
      <div class="satir">
        <div>
          <label>MTPI (−1.00 … +1.00) <span class="rozet r-ekran">makro hükmü bundan türer</span></label>
          <input id="mtpiValue" type="number" step="0.01" min="-1" max="1" placeholder="-0.18" />
        </div>
        <div>
          <label>LTPI (−1.00 … +1.00) <span class="rozet r-ekran">halka + sayı</span></label>
          <input id="ltpiValue" type="number" step="0.01" min="-1" max="1" placeholder="-0.28" />
        </div>
      </div>
      <div class="satir">
        <div>
          <label>Orta vade olasılığı <span class="rozet r-zorunlu">görünmez ama zorunlu</span></label>
          <select id="mediumTermProbability"><option>HIGH</option><option selected>MEDIUM</option><option>LOW</option></select>
        </div>
        <div>
          <label>Uzun vade olasılığı <span class="rozet r-zorunlu">görünmez ama zorunlu</span></label>
          <select id="longTermProbability"><option>HIGH</option><option selected>MEDIUM</option><option>LOW</option></select>
        </div>
      </div>
      <div class="ipucu hata">Bu ikisi ekranda hiç görünmez, ama boş kalırsa uygulamada kartın tamamı "UNKNOWN" hatasına düşer.</div>
    </section>

    <section>
      <h2>Varlıklar</h2>
      <table>
        <thead><tr><th>Sembol</th><th style="width:120px">Yüzde</th><th style="width:40px"></th></tr></thead>
        <tbody id="varlikGovde"></tbody>
      </table>
      <div style="display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap">
        <button id="varlikEkle" class="ikincil">+ Satır</button>
        <button id="hepsiniSat" class="tehlike">Hepsini sat (${NAKIT_SEMBOLU} %100)</button>
        <span id="toplamYuzde" class="mini"></span>
      </div>
      <div class="ipucu">Sembol büyük harfe çevrilir. Nakit satırı tam olarak <b>${NAKIT_SEMBOLU}</b> olmalı — ekran onu "CASH" yazar.
      Yüzdeler tam sayı olmalı ve toplam 100 etmeli. Fiyat akışı BTC · ETH · SOL için kurulu.</div>
      <div class="ipucu uyari">"Hepsini sat" tek satır ${NAKIT_SEMBOLU} %100 yazar: sunucu bunu satış sinyali sayar; oyuncu Uygula'ya basınca açık sinyal pozisyonları kapanır. Yön boş kalabilir.</div>
    </section>

    <section>
      <h2>Execute kuralları <span class="rozet r-kural">ekranda görünmez · sunucuda etkin</span></h2>
      <div id="kuralGovde"></div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button id="kuralEkle" class="ikincil">+ Kural</button>
        <button id="sablonAcik" class="ikincil">Şablon: bugün açık</button>
        <button id="sablonBekle" class="ikincil">Şablon: yön yok, bekle</button>
      </div>
      <div class="ipucu">Kurallar yukarıdan aşağı denenir, <b>ilk eşleşen kazanır</b>. Boş liste = herkes uygulayabilir.</div>
    </section>

    <section>
      <h2>Metinler <span class="rozet r-kural">bugün ekranda çizilmiyor</span></h2>
      <label>Uyarı etiketi</label>
      <input id="warningLabel" placeholder="NO DIRECTION" />
      <label>Gerekçe — İngilizce</label>
      <textarea id="reasoning"></textarea>
      <label>Gerekçe — Türkçe</label>
      <textarea id="trReasoning"></textarea>
      <div class="ipucu">Bu üç alan bugün uygulamada çizilmiyor; sunucuda saklanır, yüzey açıldığı gün içerik hazır olur.</div>
    </section>

    <section>
      <h2>Kaydet</h2>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button id="yayinla" class="ana">Yeni sinyal yayınla</button>
        <button id="guncelle" class="ikincil">Mevcut sinyali güncelle</button>
      </div>
      <div class="ipucu"><b>Yeni sinyal:</b> geçmişte yeni kart açılır, uygulama ve tepki sayaçları sıfırdan başlar.
      <b>Güncelle:</b> sayaçlar korunur, geçmişte kart açılmaz. Her ikisi de sinyali takip eden oyunculara (nakitte bekleyenler dahil) bildirim gönderir.</div>
      <div id="sonuc" style="margin-top:12px"></div>
    </section>
  </div>

  <div class="onizleme">
    <section>
      <h2>Oyuncunun göreceği</h2>
      <div class="kart">
        <div class="baslik">True Position</div>
        <div id="onVarliklar" style="margin:8px 0"></div>
        <div id="onAciklama" class="mini"></div>
        <div id="onKilit" class="mini uyari" style="margin-top:6px"></div>
      </div>
      <div class="kart">
        <div id="onPiyasa" style="text-align:center;font-weight:600"></div>
        <div id="onTrend" style="text-align:center;font-weight:600"></div>
        <div id="onTrendCubuk" class="mini" style="text-align:center;margin-top:6px"></div>
      </div>
      <div class="kart">
        <div class="baslik">Macro Environment</div>
        <div id="onMakro" style="font-weight:600;margin:4px 0 10px"></div>
        <div class="mini">MTPI <span id="onMtpi"></span> · LTPI <span id="onLtpi"></span></div>
      </div>
      <div class="mini">Önizleme, uygulamanın bugünkü biçimini taklit eder (yüzde yazımı dahil).</div>
    </section>
  </div>
</div>

<script>
(function () {
  var AD = 'chw.intel.secret';
  var el = function (id) { return document.getElementById(id); };
  var anahtar = function () { return el('gizliAnahtar').value.trim(); };

  try {
    var kayitli = sessionStorage.getItem(AD);
    if (kayitli) el('gizliAnahtar').value = kayitli;
  } catch (e) { /* özel pencerede sessionStorage kapalı olabilir */ }

  // ── Varlık satırları ──────────────────────────────────────────────────
  function varlikSatiri(sembol, yuzde) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><input class="vSembol" value="' + (sembol || '') + '" placeholder="BTC" /></td>' +
      '<td><input class="vYuzde" type="number" step="1" min="0" max="100" value="' + (yuzde == null ? '' : yuzde) + '" /></td>' +
      '<td><button class="ikincil vSil" title="Satırı sil">×</button></td>';
    tr.querySelector('.vSil').addEventListener('click', function () { tr.remove(); ciz(); });
    tr.querySelector('.vSembol').addEventListener('input', function (ev) {
      ev.target.value = ev.target.value.toUpperCase(); ciz();
    });
    tr.querySelector('.vYuzde').addEventListener('input', ciz);
    return tr;
  }
  function varliklariOku() {
    var liste = [];
    var satirlar = el('varlikGovde').querySelectorAll('tr');
    for (var i = 0; i < satirlar.length; i++) {
      var s = satirlar[i].querySelector('.vSembol').value.trim().toUpperCase();
      var y = satirlar[i].querySelector('.vYuzde').value;
      if (!s && y === '') continue;
      liste.push({ symbol: s, percentage: y === '' ? NaN : Number(y) });
    }
    return liste;
  }
  el('varlikEkle').addEventListener('click', function () { el('varlikGovde').appendChild(varlikSatiri('', '')); ciz(); });
  el('hepsiniSat').addEventListener('click', function () {
    el('varlikGovde').innerHTML = '';
    el('varlikGovde').appendChild(varlikSatiri('${NAKIT_SEMBOLU}', 100));
    ciz();
  });

  // ── Execute kuralları ─────────────────────────────────────────────────
  function kuralSatiri(k) {
    k = k || {};
    var d = document.createElement('div');
    d.className = 'kuralSatir';
    d.innerHTML =
      '<input class="kLabel" placeholder="etiket" value="' + (k.label || '') + '" />' +
      '<select class="kCohort">' +
        ['ALL', 'NO_SESSION', 'BEFORE_CUTOFF', 'AFTER_CUTOFF'].map(function (c) {
          return '<option' + (k.cohort === c ? ' selected' : '') + '>' + c + '</option>';
        }).join('') +
      '</select>' +
      '<select class="kAction">' +
        ['APPLY_DISPLAYED', 'BLOCK', 'OVERRIDE_ASSETS'].map(function (a) {
          return '<option' + (k.action === a ? ' selected' : '') + '>' + a + '</option>';
        }).join('') +
      '</select>' +
      '<input class="kMesaj" placeholder="blok mesajı / tarih" value="' + (k.blockMessage || k.cutoffDate || '') + '" />' +
      '<button class="ikincil kSil">×</button>';
    d.querySelector('.kSil').addEventListener('click', function () { d.remove(); });
    return d;
  }
  function kurallariOku() {
    var liste = [];
    var satirlar = el('kuralGovde').querySelectorAll('.kuralSatir');
    for (var i = 0; i < satirlar.length; i++) {
      var s = satirlar[i];
      var cohort = s.querySelector('.kCohort').value;
      var kural = {
        label: s.querySelector('.kLabel').value || 'rule',
        cohort: cohort,
        action: s.querySelector('.kAction').value,
      };
      var ek = s.querySelector('.kMesaj').value.trim();
      if (ek) {
        if (cohort === 'BEFORE_CUTOFF' || cohort === 'AFTER_CUTOFF') kural.cutoffDate = ek;
        else kural.blockMessage = ek;
      }
      if (kural.action === 'OVERRIDE_ASSETS') kural.overrideAssets = [];
      liste.push(kural);
    }
    return liste;
  }
  el('kuralEkle').addEventListener('click', function () { el('kuralGovde').appendChild(kuralSatiri()); });
  el('sablonAcik').addEventListener('click', function () { el('kuralGovde').innerHTML = ''; });
  el('sablonBekle').addEventListener('click', function () {
    el('kuralGovde').innerHTML = '';
    el('kuralGovde').appendChild(kuralSatiri({
      label: 'No direction', cohort: 'ALL', action: 'BLOCK',
      blockMessage: 'No direction today — hold your position.',
    }));
  });

  // ── Önizleme (iOS biçimini taklit eder) ───────────────────────────────
  function makroHukmu(v) {
    if (v === '' || v == null || isNaN(v)) return '—';
    if (v >= 0.5) return 'Positive';
    if (v > 0) return 'Moderately Positive';
    if (v === 0) return 'Neutral';
    if (v > -0.5) return 'Moderately Negative';
    return 'Negative';
  }
  function yuzdeBicimi(p) {
    if (isNaN(p)) return '—';
    return Number.isInteger(p) ? p.toFixed(1) : String(p);
  }
  function ciz() {
    var varliklar = varliklariOku();
    var toplam = 0;
    var kutu = '';
    for (var i = 0; i < varliklar.length; i++) {
      var a = varliklar[i];
      if (!isNaN(a.percentage)) toplam += a.percentage;
      var etiket = a.symbol === '${NAKIT_SEMBOLU}' ? 'CASH' : 'Spot ' + a.symbol;
      kutu += '<div class="varlik"><span>' + etiket + '</span><span>%' + yuzdeBicimi(a.percentage) + '</span></div>';
    }
    el('onVarliklar').innerHTML = kutu || '<div class="mini">varlık yok — sheet kalıcı kapalı olur</div>';
    var t = el('toplamYuzde');
    t.textContent = 'Toplam: %' + toplam;
    t.className = Math.abs(toplam - 100) < 0.1 ? 'mini tamam' : 'mini hata';

    el('onAciklama').textContent = el('description').value || '(açıklama boş — ekranda yalnız onay ikonu kalır)';
    el('onKilit').textContent = el('executeAllowed').checked ? '' : 'Execute kilitli (sebep yazılmaz)';
    el('onPiyasa').textContent = el('currentMarket').value || 'Current Market';
    el('onTrend').textContent = el('marketTrend').value || 'No Trend';

    var tv = el('trendValue').value === '' ? NaN : Number(el('trendValue').value);
    el('onTrendCubuk').textContent = isNaN(tv) || tv === 0
      ? 'çubuk çizilmez'
      : (tv > 0 ? 'yeşil çubuk sağa ' : 'kırmızı çubuk sola ') + Math.round(Math.abs(tv) * 100) + '%';

    var mt = el('mtpiValue').value === '' ? NaN : Number(el('mtpiValue').value);
    var lt = el('ltpiValue').value === '' ? NaN : Number(el('ltpiValue').value);
    el('onMakro').textContent = makroHukmu(mt);
    el('onMtpi').textContent = isNaN(mt) ? '—' : mt;
    el('onLtpi').textContent = isNaN(lt) ? '—' : lt;
  }
  ['description', 'currentMarket', 'marketTrend', 'trendValue', 'mtpiValue', 'ltpiValue'].forEach(function (id) {
    el(id).addEventListener('input', ciz);
  });
  el('executeAllowed').addEventListener('change', ciz);

  // ── Sunucu ────────────────────────────────────────────────────────────
  function govde() {
    var g = {
      truePositionLabel: el('truePositionLabel').value || null,
      warningLabel: el('warningLabel').value || null,
      reasoning: el('reasoning').value || null,
      currentMarket: el('currentMarket').value,
      marketTrend: el('marketTrend').value,
      trendValue: el('trendValue').value === '' ? undefined : Number(el('trendValue').value),
      mediumTermProbability: el('mediumTermProbability').value,
      mtpiValue: el('mtpiValue').value === '' ? undefined : Number(el('mtpiValue').value),
      longTermProbability: el('longTermProbability').value,
      ltpiValue: el('ltpiValue').value === '' ? undefined : Number(el('ltpiValue').value),
      description: el('description').value,
      executeAllowed: el('executeAllowed').checked,
      executeRules: kurallariOku(),
      assets: varliklariOku(),
      tr: { description: el('trDescription').value || null, reasoning: el('trReasoning').value || null },
    };
    return g;
  }
  function yaz(mesaj, sinif) {
    el('sonuc').innerHTML = '<div class="' + (sinif || 'mini') + '">' + mesaj + '</div>';
  }
  function istek(yol, yontem, veri) {
    try { sessionStorage.setItem(AD, anahtar()); } catch (e) { /* yok sayılır */ }
    return fetch(yol, {
      method: yontem,
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': anahtar() },
      body: veri ? JSON.stringify(veri) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, kod: r.status, j: j }; });
    });
  }
  function hatalariBas(c) {
    var liste = c.j && c.j.hatalar ? c.j.hatalar : null;
    if (liste && liste.length) {
      yaz('<b class="hata">Kaydedilmedi (' + liste.length + ' engel):</b><ul><li>' + liste.join('</li><li>') + '</li></ul>', 'mini');
    } else {
      yaz('<span class="hata">HTTP ' + c.kod + ' — ' + ((c.j && (c.j.message || c.j.error)) || 'bilinmeyen hata') + '</span>', 'mini');
    }
  }

  el('baglan').addEventListener('click', function () {
    el('baglantiDurumu').textContent = 'okunuyor…';
    istek('/admin/intel/current', 'GET').then(function (c) {
      if (!c.ok) {
        // İki arıza AYRI konuşur (bkz. rota dosyasındaki kapı notu):
        // 401 = yazdığın anahtar yanlış · 503 = sunucuda anahtar hiç tanımlı değil.
        var sebep = c.kod === 401 ? ' — yazdığın anahtar yanlış'
          : c.kod === 503 ? ' — sunucuda anahtar TANIMLI DEĞİL: kapı kurulmamış (senin anahtarınla ilgisi yok)'
          : '';
        el('baglantiDurumu').innerHTML = '<span class="hata">HTTP ' + c.kod + sebep + '</span>';
        return;
      }
      var s = c.j.data;
      el('truePositionLabel').value = s.truePositionLabel || '';
      el('warningLabel').value = s.warningLabel || '';
      el('reasoning').value = s.reasoning || '';
      el('currentMarket').value = s.currentMarket || '';
      el('marketTrend').value = s.marketTrend || '';
      el('trendValue').value = s.trendValue == null ? '' : s.trendValue;
      el('mediumTermProbability').value = s.mediumTermProbability || 'MEDIUM';
      el('mtpiValue').value = s.mtpiValue == null ? '' : s.mtpiValue;
      el('longTermProbability').value = s.longTermProbability || 'MEDIUM';
      el('ltpiValue').value = s.ltpiValue == null ? '' : s.ltpiValue;
      el('description').value = s.description || '';
      el('executeAllowed').checked = s.executeAllowed !== false;
      el('trDescription').value = (s.tr && s.tr.description) || '';
      el('trReasoning').value = (s.tr && s.tr.reasoning) || '';

      el('varlikGovde').innerHTML = '';
      (s.assets || []).forEach(function (a) { el('varlikGovde').appendChild(varlikSatiri(a.symbol, a.percentage)); });
      if (!(s.assets || []).length) el('varlikGovde').appendChild(varlikSatiri('', ''));

      el('kuralGovde').innerHTML = '';
      var kurallar = s.executeRules;
      if (typeof kurallar === 'string') { try { kurallar = JSON.parse(kurallar); } catch (e) { kurallar = []; } }
      (kurallar || []).forEach(function (k) { el('kuralGovde').appendChild(kuralSatiri(k)); });

      // 🔴 TAZELİK YAYIN ANINDAN (2026-12-02). Eskiden 'updatedAt' okunuyordu; o alan
      // her oyuncu Uygula'ya bastığında (uygulama sayacı) da değişiyor → 3 aylık donuk
      // sinyal "1 saat önce yazıldı" görünüyordu. Yayın anı 'createdAt'tir; günlük
      // düzende her gün "Yeni sinyal yayınla" yeni bir createdAt doğurur.
      var yayin = new Date(s.createdAt);
      var yayinSaat = Math.round((Date.now() - yayin.getTime()) / 36e5);
      var bugunUtc = new Date().toISOString().slice(0, 10);
      var bugunYazildi = yayin.toISOString().slice(0, 10) === bugunUtc;
      el('yayinOzeti').innerHTML =
        (bugunYazildi
          ? '<div class="tamam" style="font-weight:700">✓ Bugünün sinyali yayında (' + bugunUtc + ' UTC).</div>'
          : '<div class="uyari" style="font-weight:700;font-size:14px">⚠ BUGÜNÜN SİNYALİ HENÜZ YAYINLANMADI — yayındaki sinyal ' +
            yayin.toISOString().slice(0, 10) + ' tarihli (' + yayinSaat + ' saat önce). Formu doldurup "Yeni sinyal yayınla"ya bas.</div>') +
        'kimlik <b>' + String(s.id).slice(0, 8) + '</b> · yayın <b>' + yayinSaat + ' saat önce</b>' +
        ' · uygulama sayısı <b>' + (s.executeCount || 0) + '</b> · tepki <b>' + (s.reactionCount || 0) + '</b>' +
        '<div class="mini">Bu üç sayı sisteme aittir; panel onlara dokunmaz. "Mevcut sinyali güncelle" yayın tarihini değiştirmez — günlük sinyal için "Yeni sinyal yayınla".</div>';
      el('baglantiDurumu').innerHTML = '<span class="tamam">okundu</span>';
      ciz();
    });
  });

  el('yayinla').addEventListener('click', function () {
    yaz('gönderiliyor…');
    istek('/admin/intel', 'POST', govde()).then(function (c) {
      if (!c.ok) return hatalariBas(c);
      yaz('<span class="tamam">Yeni sinyal yayınlandı.</span> Geçmişte kart açıldı, sayaçlar sıfırdan başladı, takip eden oyunculara bildirim gitti.');
      el('baglan').click();
    });
  });
  el('guncelle').addEventListener('click', function () {
    yaz('gönderiliyor…');
    istek('/admin/intel/current', 'PATCH', govde()).then(function (c) {
      if (!c.ok) return hatalariBas(c);
      yaz('<span class="tamam">Mevcut sinyal güncellendi.</span> Sayaçlar korundu, geçmişte kart açılmadı, takip eden oyunculara bildirim gitti.');
      el('baglan').click();
    });
  });

  el('varlikGovde').appendChild(varlikSatiri('', ''));
  ciz();
})();
</script>
</body>
</html>`;
