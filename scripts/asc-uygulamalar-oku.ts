// ASC — SALT OKUR: hesaptaki uygulama kayıtları + her birinin son build'leri. Yalnız GET.
import fs from 'fs';
import jwt from 'jsonwebtoken';

const KOK = '/Users/ustareader/Documents/CryptoH1/CryptoHighwayServer/.claude/worktrees/kusak-0';
const API = 'https://api.appstoreconnect.apple.com';
const t = jwt.sign(
  { iss: process.env.ASC_ISSUER_ID, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 900 },
  fs.readFileSync(process.env.ASC_KEY_PATH ?? `${KOK}/secrets/AuthKey_${process.env.ASC_KEY_ID}.p8`),
  { algorithm: 'ES256', keyid: process.env.ASC_KEY_ID },
);
const g = async (u: string) => (await fetch(API + u, { headers: { Authorization: `Bearer ${t}` } })).json() as any;

(async () => {
  const apps = await g('/v1/apps?limit=50&fields[apps]=name,bundleId');
  for (const a of apps.data ?? []) {
    console.log(`\n## ${a.attributes.name} · ${a.attributes.bundleId}`);
    const b = await g(`/v1/builds?filter[app]=${a.id}&sort=-uploadedDate&limit=3&fields[builds]=version,uploadedDate,processingState`);
    for (const x of b.data ?? []) console.log(`   build ${x.attributes.version} · ${x.attributes.uploadedDate.slice(0, 10)} · ${x.attributes.processingState}`);
    const v = await g(`/v1/apps/${a.id}/appStoreVersions?limit=2&fields[appStoreVersions]=versionString,appStoreState`);
    for (const x of v.data ?? []) console.log(`   sürüm ${x.attributes.versionString} · ${x.attributes.appStoreState}`);
  }
  if (apps.errors) console.log('HATA', JSON.stringify(apps.errors).slice(0, 200));
})();
