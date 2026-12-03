import subprocess, sys
# Damga sökümü nöbetinin mutasyon koşucusu (2026-12-03, HUKUM a4f27c0).
# Her mutasyon kaynağa uygulanır, YALNIZ izole test kutusunda koşulur
# (npm run test:izole · --rootDir çalışma ağacı), sonra git checkout ile geri alınır.
# Kullanım (çalışma ağacının kökünden): python3 -I tools/nobet/damga_sokumu_mutasyon.py
import os
WT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
MAIN=os.path.abspath(os.path.join(WT,'..','..','..'))  # .claude/worktrees/<ad> → ana depo
REL=os.path.relpath(WT,MAIN)
M=[
 ('M1','src/seed/notification-templates.data.ts',"'{{symbol}} {{side}} pozisyonun açıldı.'","'{{symbol}} {{side}} pozisyonun açıldı. Simülasyon.'"),
 ('M2','src/features/leverage/activeMission/tp-sl.band.ts',"liquidation happens first — the stop","liquidation happens first in this simulation — the stop"),
 ('M3','src/features/app/disclaimer.config.ts',"there is no real money, no real trades, and no deposits or withdrawals","there are no deposits or withdrawals"),
 ('M4','src/seed/content-translation.seed.ts',"MARKET: 'Gerçek disiplin.'","MARKET: 'Simüle piyasa. Gerçek disiplin.'"),
]
for ad,f,a,b in M:
    p=f'{WT}/{f}'; s=open(p,encoding='utf-8').read()
    assert s.count(a)==1,(ad,s.count(a))
    open(p,'w',encoding='utf-8').write(s.replace(a,b))
    r=subprocess.run(['npm','run','test:izole','--','--rootDir',REL,'tests/notification/oyuncu-metni-damga-yok.test.ts'],cwd=MAIN,capture_output=True,text=True)
    out=r.stdout+r.stderr
    subprocess.run(['git','checkout','--',f],cwd=WT,check=True)
    lines=[l for l in out.splitlines() if l.startswith(('PASS','FAIL','Tests:','Test Suites:')) or '✕' in l]
    print(f'== {ad} {f} rc={r.returncode}'); print('\n'.join(lines))
print(subprocess.run(['git','status','--short'],cwd=WT,capture_output=True,text=True).stdout)
